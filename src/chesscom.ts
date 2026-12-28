import { Chess } from 'chess.js';

export type Color = 'w' | 'b';
export interface Game {
  url: string;
  color: Color;
  rating: number;
  opponent: string;
  timeClass: string;
  endTime: number;
  /** SAN moves from the standard start position. */
  moves: string[];
}

export type FetchErrorKind = 'not-found' | 'no-games' | 'rate-limit' | 'network';
export class ChessComError extends Error {
  constructor(public kind: FetchErrorKind) {
    super(kind);
  }
}

type FetchFn = (url: string) => Promise<Response>;
const BASE = 'https://api.chess.com/pub/player/';

async function getJson(url: string, fetchFn: FetchFn): Promise<any> {
  let res: Response;
  try {
    res = await fetchFn(url);
  } catch {
    throw new ChessComError('network');
  }
  if (res.status === 404 || res.status === 410) throw new ChessComError('not-found');
  if (res.status === 429) throw new ChessComError('rate-limit');
  if (!res.ok) throw new ChessComError('network');
  return res.json();
}

function parseGame(raw: any, username: string): Game | null {
  // Variants and custom start positions would teach the wrong lessons.
  if (raw.rules !== 'chess' || !raw.pgn || /\[SetUp "1"\]/.test(raw.pgn)) return null;
  const isWhite = raw.white.username.toLowerCase() === username;
  const me = isWhite ? raw.white : raw.black;
  const chess = new Chess();
  try {
    chess.loadPgn(raw.pgn);
  } catch {
    return null;
  }
  const moves = chess.history();
  if (moves.length < 10) return null;
  return {
    url: raw.url,
    color: isWhite ? 'w' : 'b',
    rating: me.rating,
    opponent: (isWhite ? raw.black : raw.white).username,
    timeClass: raw.time_class,
    endTime: raw.end_time,
    moves,
  };
}

/** Newest first. */
export async function fetchRecentGames(
  name: string,
  limit = 50,
  fetchFn: FetchFn = (u) => fetch(u),
): Promise<Game[]> {
  const username = name.trim().toLowerCase();
  const { archives } = await getJson(`${BASE}${encodeURIComponent(username)}/games/archives`, fetchFn);
  const games: Game[] = [];
  // Chess.com throttles parallel requests, so months are read one at a time.
  for (const month of [...archives].reverse()) {
    const data = await getJson(month, fetchFn);
    const parsed = [...data.games]
      .sort((a: any, b: any) => b.end_time - a.end_time)
      .slice(0, 300);
    for (const raw of parsed) {
      const game = parseGame(raw, username);
      if (game) games.push(game);
      if (games.length >= limit) return games;
    }
  }
  if (!games.length) throw new ChessComError('no-games');
  return games;
}
