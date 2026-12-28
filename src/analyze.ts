import { Chess } from 'chess.js';
import type { Game } from './chesscom';
import { winPercent, type Evaluator, type Line } from './engine';
import { detectTactic, endgameTheme, type Theme } from './themes';

export interface Mistake {
  gameUrl: string;
  opponent: string;
  ply: number;
  fen: string;
  played: string;
  best: string;
  drop: number;
  theme: Theme;
  /** True when exactly one move is clearly right, so it works as a puzzle. */
  puzzle: boolean;
}

export const MISTAKE_DROP = 15;
const UNIQUE_MARGIN = 12;
const SCAN_NODES = 40_000;
const VERIFY_NODES = 300_000;

export function classifyMistake(before: string, best: Line, after: string, reply: Line): Theme {
  return (
    detectTactic(before, best.pv, best.mate) ??
    detectTactic(after, reply.pv, reply.mate) ??
    endgameTheme(before) ??
    'other'
  );
}

export async function analyzeGame(
  game: Game,
  engine: Evaluator,
  onPosition: (fen: string, lastMove: [string, string], bad: boolean) => void = () => {},
  scanNodes = SCAN_NODES,
  verifyNodes = VERIFY_NODES,
): Promise<Mistake[]> {
  const chess = new Chess();
  const steps = game.moves.map((san) => {
    const before = chess.fen();
    const mover = chess.turn();
    const m = chess.move(san);
    return { before, mover, uci: m.from + m.to + (m.promotion ?? ''), after: chess.fen(), over: chess.isGameOver() };
  });

  const cache = new Map<string, Line[]>();
  const scan = async (fen: string) => {
    let r = cache.get(fen);
    if (!r) cache.set(fen, (r = await engine.evaluate(fen, scanNodes)));
    return r;
  };

  const mistakes: Mistake[] = [];
  for (const [ply, s] of steps.entries()) {
    if (s.mover !== game.color) continue;
    const move: [string, string] = [s.uci.slice(0, 2), s.uci.slice(2, 4)];
    // A move that ends the game is mate (fine) or a draw we do not judge.
    if (s.over) continue;
    const [b] = await scan(s.before);
    const [a] = await scan(s.after);
    const suspicious = !!b && !!a && b.pv[0] !== s.uci && winPercent(b.cp) - winPercent(-a.cp) >= MISTAKE_DROP;
    if (!suspicious) {
      onPosition(s.after, move, false);
      continue;
    }
    const lines = await engine.evaluate(s.before, verifyNodes, 2);
    const [reply] = await engine.evaluate(s.after, verifyNodes);
    const best = lines[0];
    const drop = best && reply ? winPercent(best.cp) - winPercent(-reply.cp) : 0;
    const real = drop >= MISTAKE_DROP && best.pv[0] !== s.uci;
    onPosition(s.after, move, real);
    if (!real) continue;
    const second = lines[1];
    mistakes.push({
      gameUrl: game.url,
      opponent: game.opponent,
      ply,
      fen: s.before,
      played: s.uci,
      best: best.pv[0],
      drop: Math.round(drop),
      theme: classifyMistake(s.before, best, s.after, reply),
      puzzle: !!second && winPercent(best.cp) - winPercent(second.cp) >= UNIQUE_MARGIN,
    });
  }
  return mistakes;
}
