import { createRequire } from 'node:module';
import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { analyzeGame, type Mistake } from '../src/analyze';
import { fetchRecentGames, type Game } from '../src/chesscom';
import { Engine, parseInfo, winPercent } from '../src/engine';
import { centre, shaft, squareAt, toggleMark } from '../src/marks';
import { PuzzleRun } from '../src/puzzle';
import { rowToPuzzle } from '../src/puzzles';
import { detectTactic, endgameTheme, pinnedSquares } from '../src/themes';
import { answer, buildLevel, nextRating, pickThemes, type Puzzle, type Trainable } from '../src/training';

const pgn = '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. d3 Bc5 5. O-O O-O 6. c3 d6 *';
const raw = (over = {}) => ({
  url: 'u1', rules: 'chess', pgn, time_class: 'rapid', end_time: 5,
  white: { username: 'Me', rating: 1100 }, black: { username: 'Foe', rating: 1200 }, ...over,
});
const api = (months: Record<string, any[]>) => async (url: string) =>
  url.endsWith('/archives')
    ? Response.json({ archives: Object.keys(months) })
    : Response.json({ games: months[url] });

describe('fetchRecentGames', () => {
  it('reads newest first across months, skipping variants and set-up positions', async () => {
    const games = await fetchRecentGames(' ME ', 3, api({
      m1: [raw({ url: 'old' })],
      m2: [raw({ url: 'a', end_time: 1 }), raw({ url: 'b', end_time: 9 }), raw({ rules: 'chess960' }),
        raw({ pgn: '[SetUp "1"]\n' + pgn })],
    }));
    expect(games.map((g) => g.url)).toEqual(['b', 'a', 'old']);
    expect(games[0]).toMatchObject({ color: 'w', rating: 1100, opponent: 'Foe' });
    expect(games[0].moves).toHaveLength(12);
  });
  it.each([[404, 'not-found'], [429, 'rate-limit'], [500, 'network']])('maps %i to %s', async (status, kind) => {
    await expect(fetchRecentGames('x', 5, async () => new Response('{}', { status }))).rejects.toMatchObject({ kind });
  });
  it('reports an account without games', async () => {
    await expect(fetchRecentGames('x', 5, api({}))).rejects.toMatchObject({ kind: 'no-games' });
  });
});

describe('themes', () => {
  it('names a knight fork of king and rook', () => {
    expect(detectTactic('r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1', ['d5c7', 'e8d7', 'c7a8'], null)).toBe('fork');
  });
  it('names an undefended piece', () => {
    expect(detectTactic('4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1', ['d1d5', 'e8e7'], null)).toBe('hangingPiece');
  });
  it('does not call a defended piece hanging', () => {
    expect(detectTactic('4k3/8/4p3/3n4/8/8/8/3RK3 w - - 0 1', ['d1d5', 'e6d5'], null)).toBeNull();
  });
  it('names a pin that wins the pinned piece', () => {
    expect(detectTactic('4k3/8/2n5/8/3P4/8/8/4KB2 w - - 0 1', ['f1b5', 'e8d7', 'd4d5', 'd7d6', 'b5c6'], null)).toBe('pin');
  });
  it('names mate and leaves quiet moves unnamed', () => {
    expect(detectTactic(new Chess().fen(), ['e2e4'], 2)).toBe('mate');
    expect(detectTactic(new Chess().fen(), ['e2e4', 'e7e5'], null)).toBeNull();
  });
  it('finds pinned pieces, but not behind a second blocker', () => {
    expect(pinnedSquares(new Chess('4k3/3p4/2n5/1B6/8/8/8/4K3 b - - 0 1'), 'b')).toEqual([]);
    expect(pinnedSquares(new Chess('4k3/3n4/8/1B6/8/8/8/4K3 b - - 0 1'), 'b')).toEqual(['d7']);
  });
  it('names endgames', () => {
    expect(endgameTheme('4k3/4p3/8/8/8/8/4P3/4K3 w - - 0 1')).toBe('pawnEndgame');
    expect(endgameTheme('r3k3/4p3/8/8/8/8/4P3/R3K3 w - - 0 1')).toBe('rookEndgame');
    expect(endgameTheme(new Chess().fen())).toBeNull();
  });
});

describe('engine output', () => {
  it('parses scores and ignores bounds', () => {
    expect(parseInfo('info depth 9 multipv 2 score cp -31 nodes 5 pv e2e4 e7e5')).toEqual({ index: 1, line: { cp: -31, mate: null, pv: ['e2e4', 'e7e5'] } });
    expect(parseInfo('info depth 9 score mate -2 pv e2e4')!.line).toMatchObject({ cp: -10000, mate: -2 });
    expect(parseInfo('info depth 9 score cp 5 lowerbound nodes 5 pv e2e4')).toBeNull();
    expect(winPercent(0)).toBe(50);
  });
});

const mistake = (over: Partial<Mistake> = {}): Mistake => ({
  gameUrl: 'g', opponent: 'Foe', ply: 1, fen: new Chess().fen(), played: 'e2e3', best: 'e2e4', drop: 30, theme: 'fork', puzzle: false, ...over,
});
const pool = async (theme: Trainable): Promise<Puzzle[]> =>
  Array.from({ length: 200 }, (_, i) => ({ id: `${theme}${i}`, fen: '', moves: [], rating: 500 + i * 10, theme, source: 'lichess', link: '' }));

describe('levels', () => {
  it('draws weak themes in proportion, never the unnamed ones', () => {
    const list = [...Array(3).fill(mistake()), mistake({ theme: 'pin' }), mistake({ theme: 'other' })];
    let i = 0;
    const themes = pickThemes(list, 100, () => (i++ % 100) / 100);
    expect(themes.filter((t) => t === 'fork')).toHaveLength(75);
    expect(themes.filter((t) => t === 'pin')).toHaveLength(25);
  });
  it('builds 5 distinct unsolved puzzles near the level, one from own games', async () => {
    const own = Array.from({ length: 5 }, (_, ply) => mistake({ ply, puzzle: true }));
    const l = await buildLevel(own, 1000, new Set(['fork50', 'own:g#0']), pool);
    expect(new Set(l.map((p) => p.id)).size).toBe(5);
    expect(l.filter((p) => p.source === 'own')).toHaveLength(1);
    expect(l.some((p) => ['fork50', 'own:g#0'].includes(p.id))).toBe(false);
    expect(l.every((p) => Math.abs(p.rating - 1000) <= 250)).toBe(true);
  });
  it('builds a level without any mistakes', async () => {
    expect(await buildLevel([], 1000, new Set(), pool)).toHaveLength(5);
  });
  it('fills up when the weak theme runs out', async () => {
    expect(await buildLevel([mistake()], 1000, new Set(), async (t) => (t === 'fork' ? (await pool(t)).slice(0, 2) : pool(t)))).toHaveLength(5);
  });
  it('always gets harder, more so after a clean level', () => {
    expect([0, 1, 9].map((m) => nextRating(1000, m))).toEqual([1040, 1025, 1010]);
    expect(nextRating(2790, 0)).toBe(2800);
  });
  it('brings a missed puzzle back at the end, so the level ends only when all are solved', async () => {
    const [a, b] = await pool('fork');
    let l = answer({ queue: [a, b], done: 0, misses: 0, themes: [] }, false);
    expect(l).toEqual({ queue: [b, a], done: 0, misses: 1, themes: [] });
    l = answer(answer(l, true), true);
    expect(l).toEqual({ queue: [], done: 2, misses: 1, themes: [] });
  });
});

describe('PuzzleRun', () => {
  // Two-move line: 1.Re8+ Rxe8 2.Rxe8#
  const p = rowToPuzzle(['id1', 'r5k1/5ppp/8/8/8/8/4RPPP/r3R1K1 b - - 0 1', 'a1a2 e2e8 a8e8 e1e8', 900], 'mate');
  it('starts after the lead move and plays replies', () => {
    const run = new PuzzleRun(p);
    expect(run.chess.turn()).toBe('w');
    expect(run.attempt('e2e8')).toEqual({ result: 'continue', reply: 'a8e8' });
    expect(run.attempt('e1e8').result).toBe('solved');
    expect(run.failed).toBe(false);
  });
  it('takes back a wrong move and remembers the miss', () => {
    const run = new PuzzleRun(p);
    const fen = run.chess.fen();
    expect(run.attempt('e2e3').result).toBe('wrong');
    expect(run.chess.fen()).toBe(fen);
    expect(run.failed).toBe(true);
  });
  it('accepts a different checkmate', () => {
    const run = new PuzzleRun({ ...p, fen: '7k/8/5KQ1/8/8/8/8/8 w - - 0 1', moves: ['g6g7'] });
    expect(run.attempt('g6h5').result).toBe('wrong');
    const run2 = new PuzzleRun({ ...p, fen: '6k1/8/6K1/8/8/8/8/R6Q w - - 0 1', moves: ['a1a8'] });
    expect(run2.attempt('h1a8').result).toBe('solved');
  });
});

describe('analysis with the real engine', () => {
  it('finds the blunder that hangs mate, and only charges the player', async () => {
    const lines: ((l: string) => void)[] = [];
    const sf = createRequire(import.meta.url)('stockfish')('lite-single', (l: string) => lines.forEach((f) => l.split('\n').forEach((x) => f(x))));
    const engine = new Engine({ postMessage: (c) => sf.processCommand(c), onLine: (f) => lines.push(f), terminate: () => sf.terminate() });
    await engine.init();
    const game: Game = { url: 'g', color: 'b', rating: 800, opponent: 'Foe', timeClass: 'rapid', endTime: 0, moves: ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#'] };
    const found = await analyzeGame(game, engine);
    engine.terminate();
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ ply: 5, played: 'g8f6', theme: 'mate' });
  }, 30_000);
});

describe('drawn marks', () => {
  it('maps squares both ways from either side', () => {
    for (const side of ['w', 'b'] as const)
      for (const sq of ['a1', 'e4', 'h8', 'b7']) {
        const [x, y] = centre(sq, side);
        expect(squareAt(x / 8, y / 8, side)).toBe(sq);
      }
    expect(centre('a1', 'w')).toEqual([0.5, 7.5]);
    expect(squareAt(1.01, 0.5, 'w')).toBeNull();
  });
  it('bends only for knight moves, long leg first', () => {
    const path = shaft(centre('g1', 'w'), centre('f3', 'w'));
    expect(path).toHaveLength(3);
    expect(path[1]).toEqual(centre('g3', 'w'));
    expect(shaft(centre('a1', 'w'), centre('h8', 'w'))).toHaveLength(2);
  });
  it('removes a repeated mark and recolours a different one', () => {
    const m = { from: 'e2', to: 'e4', tint: 'orange' } as const;
    expect(toggleMark([m], { ...m })).toEqual([]);
    expect(toggleMark([m], { ...m, tint: 'green' })).toEqual([{ ...m, tint: 'green' }]);
  });
});
