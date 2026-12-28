// Streams the public Lichess puzzle database (CC0) and writes one small JSON file per theme.
// Usage: node scripts/build-puzzles.mjs [rowsToRead] [localFile.csv.zst]
import { createReadStream, mkdirSync, writeFileSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';
import { spawn } from 'node:child_process';

const URL_ = 'https://database.lichess.org/lichess_db_puzzle.csv.zst';
const MAX_ROWS = Number(process.argv[2] ?? 1_500_000);
const PER_BAND = 60;
const THEMES = {
  mate: ['mateIn1', 'mateIn2', 'mateIn3', 'mateIn4'],
  fork: ['fork'],
  pin: ['pin'],
  hangingPiece: ['hangingPiece'],
  pawnEndgame: ['pawnEndgame'],
  rookEndgame: ['rookEndgame'],
  minorEndgame: ['bishopEndgame', 'knightEndgame'],
  queenEndgame: ['queenEndgame'],
};

let stop = () => {};
function open() {
  if (process.argv[3]) return createReadStream(process.argv[3]);
  // curl honours system proxy settings, which Node's fetch does not by default.
  const curl = spawn('curl', ['-sSfL', URL_], { stdio: ['ignore', 'pipe', 'inherit'] });
  // Stopping early is normal; end curl first so it does not report a broken pipe.
  stop = () => curl.kill();
  return curl.stdout;
}

/**
 * The file is in pzstd format: every compressed frame follows a 12-byte skippable
 * frame that holds its length. Node's decompressor rejects those, so step over them.
 */
async function* readLines(stream) {
  let buf = Buffer.alloc(0);
  let chunks = [];
  let size = 0;
  let need = 12;
  let tail = '';
  for await (const chunk of stream) {
    chunks.push(chunk);
    size += chunk.length;
    while (size >= need) {
      buf = Buffer.concat(chunks);
      if (buf.readUInt32LE(0) !== 0x184d2a50) throw new Error('Unexpected puzzle file format');
      need = 12 + buf.readUInt32LE(8);
      if (buf.length < need) {
        chunks = [buf];
        break;
      }
      const lines = (tail + zstdDecompressSync(buf.subarray(12, need)).toString()).split('\n');
      tail = lines.pop();
      yield* lines;
      chunks = [buf.subarray(need)];
      size = chunks[0].length;
      need = 12;
    }
  }
}

const bands = {};
const src = open();
let rows = 0;
for await (const line of readLines(src)) {
  if (line.startsWith('PuzzleId')) continue;
  if (++rows > MAX_ROWS) break;
  const [id, fen, moves, rating, dev, popularity, plays, themes] = line.split(',');
  if (!themes || +dev > 100 || +popularity < 85 || +plays < 200) continue;
  const tags = themes.split(' ');
  const band = Math.floor(+rating / 100);
  if (band < 4 || band > 28) continue;
  // One theme per puzzle, so it never shows up twice under different names.
  const theme = Object.keys(THEMES).find((t) => THEMES[t].some((x) => tags.includes(x)));
  if (!theme) continue;
  const list = ((bands[theme] ??= {})[band] ??= []);
  if (list.length < PER_BAND) list.push([id, fen, moves, +rating]);
}
stop();
src.destroy();
if (!Object.keys(bands).length) {
  console.error('No puzzles read; nothing written.');
  process.exit(1);
}
mkdirSync('public/puzzles', { recursive: true });
for (const theme of Object.keys(THEMES)) {
  const list = Object.values(bands[theme] ?? {}).flat();
  writeFileSync(`public/puzzles/${theme}.json`, JSON.stringify(list));
  console.log(theme.padEnd(14), list.length);
}
console.log('rows read:', Math.min(rows, MAX_ROWS));
process.exit(0);
