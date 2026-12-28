import type { Mistake } from './analyze';
import type { Theme } from './themes';

export interface Puzzle {
  id: string;
  fen: string;
  /** UCI moves, starting with the solver's move. */
  moves: string[];
  /** Opponent move that led here, for highlighting. */
  lead?: string;
  rating: number;
  theme: Theme;
  source: 'lichess' | 'own';
  link: string;
  opponent?: string;
}

export type Trainable = Exclude<Theme, 'other'>;
export const TRAINABLE: Trainable[] = [
  'mate', 'fork', 'pin', 'hangingPiece', 'pawnEndgame', 'rookEndgame', 'minorEndgame', 'queenEndgame',
];
const BASICS: Trainable[] = ['fork', 'pin', 'hangingPiece', 'mate'];
export const SESSION_SIZE = 10;
const OWN_PER_SESSION = 3;

export const startingRating = (chesscom: number) => Math.min(2600, Math.max(600, chesscom + 200));

/** Elo against the puzzle; K shrinks so the level settles after a couple of sessions. */
export function updateRating(rating: number, puzzle: number, solved: boolean, played: number): number {
  const expected = 1 / (1 + 10 ** ((puzzle - rating) / 400));
  const k = Math.max(16, 60 - played);
  return Math.round(Math.min(3000, Math.max(400, rating + k * ((solved ? 1 : 0) - expected))));
}

export function countThemes(mistakes: Mistake[]): [Theme, number][] {
  const counts = new Map<Theme, number>();
  for (const m of mistakes) counts.set(m.theme, (counts.get(m.theme) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

/** Splits `slots` across weak themes in proportion to how often each one cost a game. */
export function allocate(mistakes: Mistake[], slots: number): Map<Trainable, number> {
  const found = countThemes(mistakes).filter((e): e is [Trainable, number] => e[0] !== 'other');
  const weights = found.length ? found : BASICS.map((t): [Trainable, number] => [t, 1]);
  const got = new Map<Trainable, number>();
  for (let i = 0; i < slots; i++) {
    let pick = weights[0][0];
    let top = -1;
    for (const [t, w] of weights) {
      const score = w / ((got.get(t) ?? 0) + 1);
      if (score > top) [pick, top] = [t, score];
    }
    got.set(pick, (got.get(pick) ?? 0) + 1);
  }
  return got;
}

export function ownPuzzles(mistakes: Mistake[], rating: number): Puzzle[] {
  return mistakes
    .filter((m) => m.puzzle)
    .map((m) => ({
      id: `own:${m.gameUrl}#${m.ply}`,
      fen: m.fen,
      moves: [m.best],
      rating,
      theme: m.theme,
      source: 'own',
      link: m.gameUrl,
      opponent: m.opponent,
    }));
}

function shuffle<T>(list: T[], random: () => number): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export async function buildSession(
  mistakes: Mistake[],
  rating: number,
  solved: Set<string>,
  load: (theme: Trainable) => Promise<Puzzle[]>,
  random: () => number = Math.random,
): Promise<Puzzle[]> {
  const own = shuffle(ownPuzzles(mistakes, rating).filter((p) => !solved.has(p.id)), random).slice(0, OWN_PER_SESSION);
  const picked: Puzzle[] = [];
  const used = new Set(solved);
  const take = async (theme: Trainable, n: number) => {
    const pool = (await load(theme)).filter((p) => !used.has(p.id));
    // The nearest 40 by difficulty, then random, so sessions vary without drifting off level.
    const near = pool.sort((a, b) => Math.abs(a.rating - rating) - Math.abs(b.rating - rating)).slice(0, Math.max(40, n));
    for (const p of shuffle(near, random).slice(0, n)) {
      picked.push(p);
      used.add(p.id);
    }
  };
  const want = SESSION_SIZE - own.length;
  for (const [theme, n] of allocate(mistakes, want)) await take(theme, n);
  for (const theme of BASICS) if (picked.length < want) await take(theme, want - picked.length);
  return shuffle([...picked, ...own], random);
}
