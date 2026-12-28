import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';

export type Theme =
  | 'mate' | 'fork' | 'pin' | 'hangingPiece'
  | 'pawnEndgame' | 'rookEndgame' | 'minorEndgame' | 'queenEndgame'
  | 'other';

export const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');

export function uciToMove(uci: string) {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] };
}

function pieces(chess: Chess) {
  return chess.board().flat().filter((p) => p !== null);
}

function balance(chess: Chess, side: Color): number {
  return pieces(chess).reduce(
    (sum, p) => (p.type === 'k' ? sum : sum + (p.color === side ? 1 : -1) * VALUE[p.type]), 0);
}

function kingSquare(chess: Chess, side: Color): Square {
  return pieces(chess).find((p) => p.type === 'k' && p.color === side)!.square;
}

/** Squares of `side`'s pieces that are absolutely pinned to their king. */
export function pinnedSquares(chess: Chess, side: Color): Square[] {
  const king = kingSquare(chess, side);
  const [kf, kr] = [king.charCodeAt(0) - 97, Number(king[1]) - 1];
  const found: Square[] = [];
  for (const [df, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    let shield: Square | null = null;
    for (let f = kf + df, r = kr + dr; f >= 0 && f < 8 && r >= 0 && r < 8; f += df, r += dr) {
      const sq = (String.fromCharCode(97 + f) + (r + 1)) as Square;
      const p = chess.get(sq);
      if (!p) continue;
      if (!shield) {
        if (p.color !== side) break;
        shield = sq;
        continue;
      }
      const slider = df && dr ? 'b' : 'r';
      if (p.color !== side && (p.type === 'q' || p.type === slider)) found.push(shield);
      break;
    }
  }
  return found;
}

/** Enemy pieces that the piece on `from` attacks and would profit from taking. */
function forkTargets(chess: Chess, from: Square): Square[] {
  const attacker = chess.get(from)!;
  const enemy = other(attacker.color);
  return pieces(chess)
    .filter((p) => p.color === enemy && p.type !== 'p')
    .filter((p) => chess.attackers(p.square, attacker.color).includes(from))
    .filter((p) => VALUE[p.type] > VALUE[attacker.type] || !chess.isAttacked(p.square, enemy))
    .map((p) => p.square);
}

/**
 * Names the tactic that the side to move wins with along `pv`, or null.
 * Deliberately strict: an unnamed mistake is better than a wrongly named one.
 */
export function detectTactic(fen: string, pv: string[], mateIn: number | null): Theme | null {
  if (mateIn !== null && mateIn > 0 && mateIn <= 4) return 'mate';
  const chess = new Chess(fen);
  const me = chess.turn();
  const start = balance(chess, me);
  let hanging = false;
  const forked = new Set<Square>();
  const pinned = new Set<Square>(pinnedSquares(chess, other(me)));
  let forkWins = false;
  let pinWins = false;

  const line = pv.slice(0, 7);
  for (let i = 0; i < line.length; i++) {
    const mine = i % 2 === 0;
    let move;
    try {
      move = chess.move(uciToMove(line[i]));
    } catch {
      break;
    }
    if (!mine) {
      // A target that moves away is no longer the forked/pinned piece.
      forked.delete(move.from);
      pinned.delete(move.from);
      continue;
    }
    if (move.captured) {
      if (forked.has(move.to)) forkWins = true;
      if (pinned.has(move.to) && move.captured !== 'p') pinWins = true;
      if (i === 0 && move.captured !== 'p' && !chess.isAttacked(move.to, other(me))) hanging = true;
    }
    if (i <= 2) {
      const targets = forkTargets(chess, move.to);
      if (targets.length >= 2) targets.forEach((t) => forked.add(t));
      pinnedSquares(chess, other(me)).forEach((s) => pinned.add(s));
    }
  }
  // The line can stop mid-exchange, so end on the opponent's reply when it does.
  const gain = balance(chess, me) - start;
  if (hanging && gain >= 2) return 'hangingPiece';
  if (gain < 1) return null;
  if (forkWins) return 'fork';
  if (pinWins) return 'pin';
  return null;
}

export function endgameTheme(fen: string): Theme | null {
  const list = pieces(new Chess(fen)).filter((p) => p.type !== 'k' && p.type !== 'p');
  if (!list.length) return 'pawnEndgame';
  const only = (...t: PieceSymbol[]) => list.every((p) => t.includes(p.type));
  if (list.length > 4) return null;
  if (only('r')) return 'rookEndgame';
  if (only('q')) return 'queenEndgame';
  if (only('n', 'b')) return 'minorEndgame';
  return null;
}
