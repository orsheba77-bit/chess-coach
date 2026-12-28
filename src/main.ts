import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import '@fontsource/ibm-plex-sans-hebrew/hebrew-400.css';
import '@fontsource/ibm-plex-sans-hebrew/hebrew-600.css';
import '@fontsource/ibm-plex-sans-hebrew/hebrew-700.css';
import '@fontsource/ibm-plex-sans-hebrew/latin-400.css';
import '@fontsource/ibm-plex-sans-hebrew/latin-600.css';
import '@fontsource/ibm-plex-sans-hebrew/latin-700.css';
import './style.css';
import { Chess } from 'chess.js';
import { analyzeGame, type Mistake } from './analyze';
import { Board } from './board';
import { ChessComError, fetchRecentGames, type Color, type FetchErrorKind, type Game } from './chesscom';
import { browserEngine } from './engine';
import type { Mark, Tint } from './marks';
import { PuzzleRun } from './puzzle';
import { loadTheme } from './puzzles';
import { lastUsername, loadProfile, saveProfile, type Profile } from './storage';
import { uciToMove, type Theme } from './themes';
import { answer, buildLevel, countThemes, LEVEL_SIZE, nextRating, startingRating } from './training';

const LIMIT = 50;
const NAMES: Record<Theme, string> = {
  mate: 'מט', fork: 'מזלג', pin: 'ריתוק', hangingPiece: 'כלי לא מוגן',
  pawnEndgame: 'סיום רגלים', rookEndgame: 'סיום צריחים', minorEndgame: 'סיום רצים ופרשים',
  queenEndgame: 'סיום מלכות', other: 'טעויות אחרות',
};
const ERRORS: Record<FetchErrorKind, string> = {
  'not-found': 'אין ב-Chess.com שחקן בשם הזה. כדאי לבדוק את האיות.',
  'no-games': 'לשחקן הזה אין משחקי שחמט רגילים שאפשר לנתח.',
  'rate-limit': 'Chess.com מגביל כרגע את קצב הבקשות. אפשר לנסות שוב בעוד דקה.',
  network: 'אין חיבור ל-Chess.com. כדאי לבדוק את האינטרנט ולנסות שוב.',
};

type Child = Node | string | null | false;
function h(tag: string, props: Record<string, any> = {}, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in el ? ((el as any)[k] = v) : el.setAttribute(k, v);
  el.append(...children.filter((c): c is Node | string => c !== null && c !== false));
  return el;
}

const ICONS = {
  pawn: '<path d="M12 3a4 4 0 0 0-2.6 7H8v2h1.9c-.2 3-1.400 4.700-3.400 6H6v3h12v-3h-.5c-2-1.300-3.200-3-3.400-6H16v-2h-1.400A4 4 0 0 0 12 3z"/>',
  crown: '<path d="M3 7l4.500 4L12 4l4.500 7L21 7l-2 11H5zM5 19.500h14V21H5z"/>',
  check: '<path d="M4 12.500l5 5L20 6.500" fill="none" stroke="currentColor" stroke-width="3.200" stroke-linecap="round" stroke-linejoin="round"/>',
  close: '<path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.500" stroke-linecap="round"/>',
  train: '<path d="M4 4h8v8H4zM12 12h8v8h-8z"/><path d="M4 4h16v16H4z" fill="none" stroke="currentColor" stroke-width="2"/>',
  mistakes: '<path d="M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM16 16l5 5" fill="none" stroke="currentColor" stroke-width="2.500" stroke-linecap="round"/>',
  draw: '<path d="M5 19L18 6M9 5h10v10" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>',
  hint: '<path d="M12 3a6 6 0 0 0-3.500 10.900V16h7v-2.100A6 6 0 0 0 12 3zM9 18h6v2.500H9z"/>',
};
function icon(name: keyof typeof ICONS): Element {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${ICONS[name]}</svg>`;
  return t.content.firstElementChild!;
}

const app = document.getElementById('app')!;
type View = 'home' | 'train' | 'mistakes' | 'puzzle' | 'done';
let view: View = 'home';
let profile: Profile;
let board: Board;
/** Bumped when the user switches player, so old analysis stops touching the page. */
let run = 0;
let progress = { done: 0, total: 0, error: '' };
let storageOk = true;
let filter: Theme | null = null;
let cursor = 0;

const save = () => { storageOk = saveProfile(profile); };
const allMistakes = (): Mistake[] => profile.games.flatMap((g) => g.mistakes);
const working = () => progress.done < progress.total && !progress.error;
const sideOf = (fen: string) => fen.split(' ')[1] as Color;
const arrow = (uci: string, tint: Tint): Mark => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), tint });
const showMistake = (m: Mistake) => board.show(m.fen, sideOf(m.fen), undefined, [arrow(m.played, 'red'), arrow(m.best, 'green')]);
const san = (fen: string, uci: string) => new Chess(fen).move(uciToMove(uci)).san;

/** The frame around the two main screens. */
function shell(content: HTMLElement) {
  const tab = (v: 'train' | 'mistakes', label: string, open: () => void) => {
    const b = h('button', { id: `tab-${v}`, onclick: open }, icon(v), h('span', {}, label));
    if (view === v) b.setAttribute('aria-current', 'page');
    return b;
  };
  const focused = document.activeElement?.id;
  app.replaceChildren(
    h('header', { className: 'bar' },
      h('div', { className: 'brand' }, icon('pawn'), h('span', {}, 'מאמן חידות')),
      h('nav', { 'aria-label': 'ראשי' }, tab('train', 'אימון', train), tab('mistakes', 'הטעויות שלי', () => mistakes())),
      h('button', { id: 'player', className: 'player', onclick: () => home() },
        h('bdi', {}, profile.username), h('span', {}, 'החלף'))),
    content);
  if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
}

function home(error = '', busy = false, name = lastUsername()) {
  run++;
  view = 'home';
  const input = h('input', {
    id: 'user', name: 'username', value: name, dir: 'ltr', autocomplete: 'off', spellcheck: false, required: true, disabled: busy,
  }) as HTMLInputElement;
  input.setAttribute('autocapitalize', 'none');
  const form = h('form', { className: 'signin' },
    h('label', { htmlFor: 'user' }, 'שם המשתמש שלך ב-Chess.com'),
    input,
    h('p', { className: 'error', role: 'alert' }, error),
    h('button', { className: 'primary', disabled: busy }, busy ? 'טוען משחקים' : 'נתח את המשחקים שלי'),
    h('p', { className: 'note' }, 'בלי סיסמה ובלי הרשמה. הכול נשמר רק בדפדפן הזה.'));
  form.onsubmit = (e) => { e.preventDefault(); void start(input.value); };
  const b = new Board();
  b.show('r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4', 'w', 'g8f6');
  app.replaceChildren(h('main', { className: 'landing' },
    h('section', {},
      h('div', { className: 'brand' }, icon('pawn'), h('span', {}, 'מאמן חידות')),
      h('h1', {}, 'חידות מתוך הטעויות שלך'),
      h('p', { className: 'lead' }, `ננתח את ${LIMIT} המשחקים האחרונים שלך, נמצא על מה הולכות הנקודות, ונבנה שלבים שמתחזקים איתך.`),
      form),
    b.el));
  if (!error && !busy && matchMedia('(pointer: fine)').matches) input.focus();
}

function mainRating(games: Game[]): number {
  const count = (c: string) => games.filter((g) => g.timeClass === c).length;
  const top = [...new Set(games.map((g) => g.timeClass))].sort((a, b) => count(b) - count(a))[0];
  return games.find((g) => g.timeClass === top)!.rating;
}

/** Opens the main screen for `username`; a returning player sees saved progress at once. */
async function start(name: string) {
  const username = name.trim().replace(/^@/, '');
  if (!username) return;
  const old = loadProfile(username);
  const open = (p: Profile) => {
    profile = p;
    board = new Board();
    filter = null;
    cursor = 0;
  };
  let mine: number;
  if (old) {
    mine = ++run;
    open(old);
    progress = { done: old.games.length, total: old.games.length, error: '' };
    train();
  } else {
    home('', true, username);
    mine = run;
  }
  let games: Game[];
  try {
    games = await fetchRecentGames(username, LIMIT);
  } catch (e) {
    if (mine !== run) return;
    const message = ERRORS[e instanceof ChessComError ? e.kind : 'network'];
    if (!old) return home(message, false, username);
    progress.error = `לא נטענו משחקים חדשים. ${message}`;
    if (view === 'train') train();
    return;
  }
  if (mine !== run) return;
  const rating = mainRating(games);
  if (!old) {
    open({ username, chesscomRating: rating, puzzleRating: startingRating(rating), levels: [], current: null, solved: [], games: [] });
  }
  profile.chesscomRating = rating;
  const known = new Map(profile.games.map((g) => [g.url, g]));
  profile.games = games.flatMap((g) => known.get(g.url) ?? []);
  save();
  const todo = games.filter((g) => !known.has(g.url));
  progress = { done: games.length - todo.length, total: games.length, error: '' };
  if (!old || view === 'train') train();
  void analyseAll(todo, games.map((g) => g.url), mine);
}

async function analyseAll(todo: Game[], order: string[], mine: number) {
  const queue = [...todo];
  const lanes = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1), queue.length);
  const lane = async (index: number) => {
    const engine = await browserEngine();
    try {
      for (let game = queue.shift(); game; game = queue.shift()) {
        const g = game;
        const mistakes = await analyzeGame(g, engine, (fen, move, bad) => {
          if (mine !== run) throw new Error('stopped');
          // Only one lane drives the board, otherwise it would flicker between games.
          if (index === 0 && view === 'train') board.show(fen, g.color, move.join(''), bad ? [{ from: move[1], tint: 'red' }] : []);
        });
        if (mine !== run) return;
        profile.games.push({ url: g.url, mistakes });
        profile.games.sort((a, b) => order.indexOf(a.url) - order.indexOf(b.url));
        progress.done++;
        save();
        if (view === 'train') train();
      }
    } finally {
      engine.terminate();
    }
  };
  const results = await Promise.allSettled(Array.from({ length: lanes }, (_, i) => lane(i)));
  if (mine !== run) return;
  if (progress.done < progress.total && results.some((r) => r.status === 'rejected'))
    progress.error = 'הניתוח נעצר לפני הסוף. רענון הדף ימשיך מהמשחק שבו עצרנו.';
  if (view === 'train') train();
}

/** Mistakes for the filter, costliest first. */
function listed(): Mistake[] {
  return allMistakes().filter((m) => !filter || m.theme === filter).sort((a, b) => b.drop - a.drop);
}

function train() {
  view = 'train';
  const counts = countThemes(allMistakes()).sort((a, b) => Number(a[0] === 'other') - Number(b[0] === 'other'));
  const max = Math.max(1, ...counts.map((c) => c[1]));
  const weakest = counts.filter(([t]) => t !== 'other').slice(0, 2).map(([t]) => NAMES[t]);
  const [worst] = allMistakes().sort((a, b) => b.drop - a.drop);
  const busy = working();
  const n = levelNumber();
  const left = profile.current?.queue.length ?? LEVEL_SIZE;

  shell(h('main', { className: 'home' },
    h('section', { className: 'next' },
      h('div', { className: 'next-head' },
        h('h1', {}, `שלב ${n}`),
        h('p', {}, profile.current ? `נשארו ${left === 1 ? 'חידה אחת' : `${left} חידות`}` : `${LEVEL_SIZE} חידות ברמה ${profile.puzzleRating}`)),
      rank(n),
      weakest.length > 0 && h('p', {}, `מותאם לחולשות שלך: ${weakest.join(', ')}.`),
      busy && h('p', { className: 'note' }, `נותחו ${progress.done} מתוך ${progress.total} משחקים. `,
        profile.games.length ? 'אפשר להתחיל כבר עכשיו, הניתוח ימשיך ברקע.' : 'בעוד רגע אפשר יהיה להתחיל.'),
      h('button', { id: 'play', className: 'primary', disabled: !profile.games.length, onclick: play },
        profile.current ? 'המשך לפתור' : `התחל את שלב ${n}`)),
    progress.error && h('p', { className: 'error', role: 'alert' }, progress.error),
    !storageOk && h('p', { className: 'error' }, 'הדפדפן לא מאפשר שמירה, ולכן ההתקדמות תימחק כשהדף ייסגר.'),
    h('dl', { className: 'facts' },
      h('div', {}, h('dt', {}, 'רמת חידות'), h('dd', {}, String(profile.puzzleRating))),
      h('div', {}, h('dt', {}, 'חידות שנפתרו'), h('dd', {}, String(profile.solved.length))),
      h('div', {}, h('dt', {}, 'דירוג ב-Chess.com'), h('dd', {}, String(profile.chesscomRating)))),
    h('section', { className: 'weak' },
      h('h2', {}, 'על מה הולכות הנקודות'),
      counts.length
        ? h('ul', {}, ...counts.map(([t, c]) => h('li', {},
            h('button', { id: `weak-${t}`, onclick: () => { filter = t; cursor = 0; mistakes(); } },
              h('span', {}, NAMES[t]),
              h('span', { className: 'meter', style: `--w:${(c / max) * 100}%` }),
              h('span', { className: 'n' }, String(c))))))
        : h('p', { className: 'note' }, busy ? 'הטעויות יופיעו כאן תוך כדי הניתוח.' : 'לא נמצאו טעויות גדולות. השלבים יתמקדו בטקטיקה בסיסית ברמה שלך.')),
    (busy || worst) && h('section', { className: 'look' },
      h('h2', {}, busy ? 'מנתח את המשחקים שלך' : 'הטעות היקרה ביותר'),
      busy && h('div', { className: 'scan' },
        h('progress', { max: progress.total, value: progress.done, 'aria-label': 'התקדמות הניתוח' }),
        h('bdi', {}, `${progress.done} / ${progress.total}`)),
      board.el,
      !busy && h('button', { onclick: () => { filter = null; cursor = 0; mistakes(); } }, 'עבור על כל הטעויות'))));
  if (!busy && worst) showMistake(worst);
}

function mistakes() {
  view = 'mistakes';
  const all = allMistakes();
  const list = listed();
  cursor = Math.min(cursor, Math.max(0, list.length - 1));
  const m = list[cursor];
  if (!m) {
    filter = null;
    return shell(h('main', { className: 'empty' }, h('h1', {}, 'אין עדיין טעויות להציג'),
      h('p', {}, working() ? 'הן יופיעו כאן אחרי שהמשחקים הראשונים ינותחו.' : 'לא נמצאו טעויות גדולות במשחקים האחרונים.'),
      h('button', { className: 'primary', onclick: train }, 'חזרה לאימון')));
  }
  const chip = (t: Theme | null, label: string, n: number) => {
    const b = h('button', { id: `chip-${t ?? 'all'}`, onclick: () => { filter = t; cursor = 0; mistakes(); } }, label, h('span', {}, String(n)));
    b.setAttribute('aria-pressed', String(filter === t));
    return b;
  };
  const step = (d: number) => () => { cursor += d; mistakes(); };
  shell(h('main', { className: 'stage' },
    board.el,
    h('section', { className: 'panel' },
      h('h1', {}, 'הטעויות שלי'),
      h('div', { className: 'chips' }, chip(null, 'הכול', all.length), ...countThemes(all).map(([t, n]) => chip(t, NAMES[t], n))),
      h('dl', { className: 'moves' },
        h('div', { className: 'played' }, h('dt', {}, 'שיחקת'), h('dd', {}, h('bdi', { dir: 'ltr' }, san(m.fen, m.played)))),
        h('div', { className: 'better' }, h('dt', {}, 'עדיף'), h('dd', {}, h('bdi', { dir: 'ltr' }, san(m.fen, m.best))))),
      h('p', {}, `${m.theme === 'other' ? '' : `${NAMES[m.theme]}. `}סיכויי הניצחון שלך ירדו ב-${m.drop} נקודות אחוז, מול `, h('bdi', {}, m.opponent), ` במהלך ${Math.floor(m.ply / 2) + 1}.`),
      h('a', { href: m.gameUrl, target: '_blank', rel: 'noopener' }, 'למשחק המלא ב-Chess.com'),
      h('div', { className: 'pager' },
        h('button', { id: 'prev', disabled: cursor === 0, onclick: step(-1) }, 'הקודמת'),
        h('bdi', {}, `${cursor + 1} / ${list.length}`),
        h('button', { id: 'following', disabled: cursor === list.length - 1, onclick: step(1) }, 'הבאה')),
      drawTools())));
  showMistake(m);
}

/** How to draw on the board: a tip for a mouse, a switch for a touch screen. */
function drawTools(): HTMLElement {
  board.drawing = false;
  const toggle = h('button', {}, icon('draw'), 'צייר חצים');
  const sync = () => toggle.setAttribute('aria-pressed', String(board.drawing));
  toggle.onclick = () => { board.drawing = !board.drawing; sync(); };
  sync();
  return h('div', { className: 'draw-tools' }, toggle,
    h('p', { className: 'note' }, 'גרירה עם הכפתור הימני מציירת חץ, ולחיצה ימנית מסמנת משבצת.'));
}

const levelNumber = () => profile.levels.length + 1;

/**
 * Levels as a pawn walking up a file: eight squares to a set, queen on the last one.
 * `at` is where the pawn stands; every earlier level is ticked off.
 */
function rank(at: number, promoted = false): HTMLElement {
  const first = Math.floor((at - 1) / 8) * 8 + 1;
  const el = h('ol', { className: 'rank', start: first }, ...Array.from({ length: 8 }, (_, i) => {
    const n = first + i;
    const state = n < at ? 'done' : n === at ? 'now' : 'ahead';
    const mark = state === 'done' ? icon('check') : state === 'now' ? icon(promoted ? 'crown' : 'pawn') : i === 7 ? icon('crown') : String(n);
    const li = h('li', { className: state }, mark);
    li.setAttribute('aria-label', `שלב ${n}, ${{ done: 'הושלם', now: promoted ? 'הושלם' : 'השלב הנוכחי', ahead: 'עדיין נעול' }[state]}`);
    return li;
  }));
  return el;
}

async function play() {
  if (!profile.current) {
    const mine = run;
    try {
      const queue = await buildLevel(allMistakes(), profile.puzzleRating, new Set(profile.solved), loadTheme);
      if (mine !== run) return;
      if (!queue.length) throw new Error('no puzzles');
      profile.current = { queue, done: 0, misses: 0, themes: queue.map((p) => p.theme) };
      save();
    } catch {
      if (mine !== run) return;
      progress.error = 'מאגר החידות לא נטען. כדאי לבדוק את האינטרנט ולנסות שוב.';
      return train();
    }
  }
  puzzle();
}

function completeLevel() {
  const { misses, themes } = profile.current!;
  const n = levelNumber();
  const before = profile.puzzleRating;
  profile.puzzleRating = nextRating(before, misses);
  profile.levels.push({ misses });
  profile.current = null;
  save();
  view = 'done';
  const promoted = n % 8 === 0;
  const go = h('button', { className: 'primary', onclick: play }, `התחל את שלב ${n + 1}`);
  app.replaceChildren(h('main', { className: 'finish' },
    h('h1', {}, `שלב ${n} הושלם`),
    promoted ? rank(n, true) : rank(n + 1),
    h('p', { className: 'lead' },
      promoted ? 'הרגלי הגיע לסוף הלוח והוכתר למלכה. ' : '',
      misses ? `פתרת את כל החידות, עם ${misses === 1 ? 'טעות אחת' : `${misses} טעויות`} בדרך.` : 'פתרת את כל החידות בלי אף טעות.'),
    h('dl', { className: 'facts' },
      h('div', {}, h('dt', {}, 'רמת חידות'), h('dd', {}, String(profile.puzzleRating), profile.puzzleRating > before && h('ins', { dir: 'ltr' }, `+${profile.puzzleRating - before}`))),
      h('div', {}, h('dt', {}, 'תרגלת'), h('dd', { className: 'text' }, [...new Set(themes)].map((t) => NAMES[t]).join(', ')))),
    h('div', { className: 'finish-actions' }, go, h('button', { onclick: train }, 'חזרה למסך הראשי'))));
  go.focus();
}

function puzzle() {
  view = 'puzzle';
  const p = profile.current!.queue[0];
  const state = new PuzzleRun(p);
  const side = state.chess.turn();
  const turn = side === 'w' ? 'תור הלבן' : 'תור השחור';
  let last = p.lead;
  let token = 0;
  const status = h('p', { className: 'status', role: 'status' });
  const actions = h('div', { className: 'actions' });

  const finish = () => {
    const ok = !state.failed;
    if (ok) profile.solved.push(p.id);
    const level = (profile.current = answer(profile.current!, ok));
    save();
    status.className = `status ${ok ? 'good' : 'bad'}`;
    status.textContent = ok ? `נכון. הנושא: ${NAMES[p.theme]}.` : `זה הפתרון. הנושא: ${NAMES[p.theme]}. החידה תחזור בסוף השלב.`;
    const go = h('button', { className: 'primary', onclick: level.queue.length ? puzzle : completeLevel }, level.queue.length ? 'לחידה הבאה' : 'סיים את השלב');
    actions.replaceChildren(go, h('a', { href: p.link, target: '_blank', rel: 'noopener' }, p.source === 'own' ? 'למשחק המלא' : 'החידה ב-Lichess'));
    marks.replaceWith((marks = tally()));
    go.focus();
  };
  const ready = () => board.play(state.chess, side, last, onMove);
  const afterMove = (uci: string, reply?: string) => {
    last = reply ?? uci;
    if (state.done) { board.show(state.chess.fen(), side, last); finish(); }
    else ready();
  };
  const onMove = (uci: string) => {
    const mine = ++token;
    const { result, reply } = state.attempt(uci);
    if (result === 'wrong') {
      status.className = 'status bad';
      status.textContent = 'לא המהלך הזה. נסה שוב.';
      setTimeout(() => { if (mine === token && status.isConnected) ready(); }, 350);
      return;
    }
    status.className = 'status good';
    status.textContent = 'נכון, ממשיכים.';
    afterMove(uci, reply);
  };
  const hint = () => {
    token++;
    state.failed = true;
    board.play(state.chess, side, last, onMove, [{ from: state.expected.slice(0, 2), tint: 'blue' }]);
    status.className = 'status';
    status.textContent = `הכלי שצריך לזוז עומד על ${state.expected.slice(0, 2)}.`;
  };
  const reveal = () => {
    const mine = ++token;
    actions.querySelectorAll('button').forEach((b) => ((b as HTMLButtonElement).disabled = true));
    const step = () => {
      if (mine !== token || !status.isConnected) return;
      const { move, reply } = state.playSolution();
      last = reply ?? move;
      board.show(state.chess.fen(), side, last);
      state.done ? finish() : setTimeout(step, 800);
    };
    step();
  };

  let marks = tally();
  actions.append(
    h('button', { onclick: hint }, icon('hint'), 'רמז'),
    h('button', { onclick: reveal }, 'הצג פתרון'));
  const quit = h('button', { className: 'quit', onclick: train }, icon('close'));
  quit.setAttribute('aria-label', 'צא מהשלב. ההתקדמות נשמרת');
  app.replaceChildren(
    h('header', { className: 'level-bar' }, quit, h('strong', {}, `שלב ${levelNumber()}`), marks),
    h('main', { className: 'stage solving' },
      board.el,
      h('section', { className: 'panel' },
        h('h1', { className: `turn ${side}` }, turn),
        h('p', { className: 'lead' }, p.source === 'own'
          ? h('span', {}, 'מהמשחק שלך מול ', h('bdi', {}, p.opponent ?? ''), '. מה היה המהלך הנכון?')
          : 'מצא את המהלך הטוב ביותר.'),
        status, actions, drawTools())));
  ready();
}

function tally(): HTMLElement {
  const { done, queue } = profile.current!;
  const total = done + queue.length;
  const el = h('ol', { className: 'tally' }, ...Array.from({ length: total }, (_, i) =>
    h('li', { className: i < done ? 'ok' : i === done ? 'now' : '' })));
  el.setAttribute('aria-label', `נפתרו ${done} מתוך ${total} חידות`);
  return el;
}

const last = lastUsername();
if (last && loadProfile(last)) void start(last);
else home();
