import type { Color } from './chesscom';

export type Tint = 'orange' | 'green' | 'red' | 'blue';
/** An arrow between two squares, or a highlighted square when `to` is missing. */
export interface Mark {
  from: string;
  to?: string;
  tint: Tint;
}

type Point = [x: number, y: number];

/** Centre of a square on an 8x8 grid as the player sees it. */
export function centre(square: string, side: Color): Point {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  return side === 'w' ? [file + 0.5, 7.5 - rank] : [7.5 - file, rank + 0.5];
}

/** Square under a point given as fractions of the board, or null outside it. */
export function squareAt(x: number, y: number, side: Color): string | null {
  if (x < 0 || y < 0 || x >= 1 || y >= 1) return null;
  const col = Math.floor(x * 8);
  const row = Math.floor(y * 8);
  return side === 'w' ? String.fromCharCode(97 + col) + (8 - row) : String.fromCharCode(104 - col) + (row + 1);
}

/** Drawing the same mark twice removes it; another colour replaces it. */
export function toggleMark(marks: Mark[], mark: Mark): Mark[] {
  const old = marks.find((m) => m.from === mark.from && m.to === mark.to);
  const rest = marks.filter((m) => m !== old);
  return old?.tint === mark.tint ? rest : [...rest, mark];
}

const START = 0.34;
const HEAD = 0.42;

/** Shaft points; a knight's move bends after its long leg. */
export function shaft(from: Point, to: Point): Point[] {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const knight = Math.abs(dx * dy) === 2;
  const corner: Point = Math.abs(dx) > Math.abs(dy) ? [to[0], from[1]] : [from[0], to[1]];
  const path = knight ? [from, corner, to] : [from, to];
  const toward = (a: Point, b: Point, d: number): Point => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [a[0] + ((b[0] - a[0]) / len) * d, a[1] + ((b[1] - a[1]) / len) * d];
  };
  return [toward(path[0], path[1], START), ...path.slice(1, -1), toward(to, path[path.length - 2], HEAD)];
}

export function markSvg({ from, to, tint }: Mark, side: Color): string {
  const a = centre(from, side);
  if (!to) return `<rect class="mark ${tint}" x="${a[0] - 0.5}" y="${a[1] - 0.5}" width="1" height="1"/>`;
  const tip = centre(to, side);
  const line = shaft(a, tip);
  const [bx, by] = line[line.length - 1];
  const [nx, ny] = [(-(tip[1] - by) / HEAD) * 0.27, ((tip[0] - bx) / HEAD) * 0.27];
  return `<g class="arrow ${tint}"><polyline points="${line.join(' ')}"/><polygon points="${bx + nx},${by + ny} ${tip} ${bx - nx},${by - ny}"/></g>`;
}
