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
export const LEVEL_SIZE = 5;
const OWN_PER_LEVEL = 1;
const TOP_RATING = 2800;

/** Lichess puzzle ratings run higher than Chess.com ones, so this makes level 1 a warm-up. */
export const startingRating = (chesscom: number) => Math.min(2500, Math.max(600, chesscom));

/** Every finished level is harder than the last; a clean one jumps further. */
export function nextRating(rating: number, misses: number): number {
  return Math.min(TOP_RATING, rating + (misses === 0 ? 40 : misses <= 2 ? 25 : 10));
}

export interface LevelState {
  /** Puzzles still to solve. A missed one goes to the back, so a level always ends solved. */
  queue: Puzzle[];
  done: number;
  misses: number;
  /** What the level trains, for the summary. */
  themes: Theme[];
}

export function answer(level: LevelState, ok: boolean): LevelState {
  const [head, ...rest] = level.queue;
  return ok
    ? { ...level, queue: rest, done: level.done + 1 }
    : { ...level, queue: [...rest, head], misses: level.misses + 1 };
}

export function countThemes(mistakes: Mistake[]): [Theme, number][] {
  const counts = new Map<Theme, number>();
  for (const m of mistakes) counts.set(m.theme, (counts.get(m.theme) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

/** Draws a theme for each slot, in proportion to how often each one cost points. */
export function pickThemes(mistakes: Mistake[], slots: number, random: () => number): Trainable[] {
  const found = countThemes(mistakes).filter((e): e is [Trainable, number] => e[0] !== 'other');
  const weights = found.length ? found : BASICS.map((t): [Trainable, number] => [t, 1]);
  const total = weights.reduce((sum, [, w]) => sum + w, 0);
  return Array.from({ length: slots }, () => {
    let r = random() * total;
    return (weights.find(([, w]) => (r -= w) < 0) ?? weights[0])[0];
  });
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

export async function buildLevel(
  mistakes: Mistake[],
  rating: number,
  solved: Set<string>,
  load: (theme: Trainable) => Promise<Puzzle[]>,
  random: () => number = Math.random,
): Promise<Puzzle[]> {
  const own = shuffle(ownPuzzles(mistakes, rating).filter((p) => !solved.has(p.id)), random).slice(0, OWN_PER_LEVEL);
  const picked: Puzzle[] = [];
  const used = new Set(solved);
  const take = async (theme: Trainable, n: number) => {
    const pool = (await load(theme)).filter((p) => !used.has(p.id));
    // The nearest 40 by difficulty, then random, so levels vary without drifting off level.
    const near = pool.sort((a, b) => Math.abs(a.rating - rating) - Math.abs(b.rating - rating)).slice(0, Math.max(40, n));
    for (const p of shuffle(near, random).slice(0, n)) {
      picked.push(p);
      used.add(p.id);
    }
  };
  const want = LEVEL_SIZE - own.length;
  for (const theme of pickThemes(mistakes, want, random)) await take(theme, 1);
  for (const theme of BASICS) if (picked.length < want) await take(theme, want - picked.length);
  return shuffle([...picked, ...own], random);
}
