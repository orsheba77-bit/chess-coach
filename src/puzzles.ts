import { Chess } from 'chess.js';
import { uciToMove } from './themes';
import type { Puzzle, Trainable } from './training';

export type Row = [id: string, fen: string, moves: string, rating: number];

/** Lichess stores the position before the opponent's last move; we start after it. */
export function rowToPuzzle([id, fen, moves, rating]: Row, theme: Trainable): Puzzle {
  const [lead, ...rest] = moves.split(' ');
  const chess = new Chess(fen);
  chess.move(uciToMove(lead));
  return {
    id, fen: chess.fen(), moves: rest, lead, rating, theme,
    source: 'lichess', link: `https://lichess.org/training/${id}`,
  };
}

const cache = new Map<Trainable, Promise<Puzzle[]>>();
export function loadTheme(theme: Trainable): Promise<Puzzle[]> {
  let p = cache.get(theme);
  if (!p) {
    p = fetch(`${import.meta.env.BASE_URL}puzzles/${theme}.json`).then(async (r) => {
      if (!r.ok) throw new Error(`puzzles ${theme}: ${r.status}`);
      return ((await r.json()) as Row[]).map((row) => rowToPuzzle(row, theme));
    });
    p.catch(() => cache.delete(theme));
    cache.set(theme, p);
  }
  return p;
}
