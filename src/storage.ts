import type { Mistake } from './analyze';

export interface Profile {
  username: string;
  chesscomRating: number;
  puzzleRating: number;
  played: number;
  history: { t: number; rating: number }[];
  solved: string[];
  /** Mistakes per analysed game URL, newest first. */
  games: { url: string; mistakes: Mistake[] }[];
}

const key = (u: string) => `chess-coach:v1:${u.toLowerCase()}`;
const LAST = 'chess-coach:last';

export function loadProfile(username: string): Profile | null {
  try {
    const raw = localStorage.getItem(key(username));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** False when the browser refuses to store (private mode, full disk). */
export function saveProfile(p: Profile): boolean {
  try {
    localStorage.setItem(key(p.username), JSON.stringify(p));
    localStorage.setItem(LAST, p.username);
    return true;
  } catch {
    return false;
  }
}

export function lastUsername(): string {
  try {
    return localStorage.getItem(LAST) ?? '';
  } catch {
    return '';
  }
}
