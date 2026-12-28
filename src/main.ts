import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import '@fontsource/miriam-libre/hebrew-700.css';
import '@fontsource/miriam-libre/latin-700.css';
import '@fontsource/assistant/hebrew-400.css';
import '@fontsource/assistant/hebrew-600.css';
import '@fontsource/assistant/latin-400.css';
import '@fontsource/assistant/latin-600.css';
import './style.css';
import { analyzeGame, type Mistake } from './analyze';
import { Board } from './board';
import { ChessComError, fetchRecentGames, type Color, type FetchErrorKind, type Game } from './chesscom';
import { browserEngine } from './engine';
import { PuzzleRun } from './puzzle';
import { loadTheme } from './puzzles';
import { lastUsername, loadProfile, saveProfile, type Profile } from './storage';
import type { Theme } from './themes';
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

const app = document.getElementById('app')!;
let profile: Profile;
let board: Board;
let panel: HTMLElement;
/** Bumped when the user switches player, so old analysis stops touching the page. */
let run = 0;
let progress = { done: 0, total: 0, error: '' };
let inTraining = false;
let selected: Theme | null = null;
let storageOk = true;

const setPanel = (...children: Child[]) => panel.replaceChildren(...children.filter((c): c is Node | string => c !== null && c !== false));
const save = () => { storageOk = saveProfile(profile); };
const allMistakes = (): Mistake[] => profile.games.flatMap((g) => g.mistakes);

function home(error = '', busy = false) {
  run++;
  const input = h('input', {
    id: 'user', name: 'username', value: lastUsername(), dir: 'ltr', autocomplete: 'off', spellcheck: false, required: true, disabled: busy,
  }) as HTMLInputElement;
  input.setAttribute('autocapitalize', 'none');
  const form = h('form', { className: 'signin' },
    h('label', { htmlFor: 'user' }, 'שם המשתמש שלך ב-Chess.com'),
    h('div', { className: 'row' }, input, h('button', { className: 'primary', disabled: busy }, busy ? 'טוען משחקים' : 'נתח את המשחקים שלי')),
    h('p', { className: 'error', role: 'alert' }, error),
    h('p', { className: 'note' }, 'בלי סיסמה ובלי הרשמה. הניתוח וההתקדמות נשארים בדפדפן הזה.'));
  form.onsubmit = (e) => { e.preventDefault(); void start(input.value); };
  const b = new Board();
  b.show('r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4', 'w', 'g8f6');
  app.replaceChildren(h('main', { className: 'table' }, b.el,
    h('section', { className: 'sheet' },
      h('h1', {}, 'חידות מתוך הטעויות שלך'),
      h('p', { className: 'lead' }, `ננתח את ${LIMIT} המשחקים האחרונים שלך, נמצא על מה הולכות הנקודות, ונבנה לך שלבים של ${LEVEL_SIZE} חידות באותם נושאים. כל שלב קשה קצת יותר מהקודם.`),
      form)));
  if (!error && !busy) input.focus();
}

function mainRating(games: Game[]): number {
  const count = (c: string) => games.filter((g) => g.timeClass === c).length;
  const top = [...new Set(games.map((g) => g.timeClass))].sort((a, b) => count(b) - count(a))[0];
  return games.find((g) => g.timeClass === top)!.rating;
}

async function start(name: string) {
  const username = name.trim().replace(/^@/, '');
  if (!username) return;
  home('', true);
  (document.getElementById('user') as HTMLInputElement).value = username;
  const mine = run;
  let games: Game[];
  try {
    games = await fetchRecentGames(username, LIMIT);
  } catch (e) {
    if (mine !== run) return;
    home(ERRORS[e instanceof ChessComError ? e.kind : 'network']);
    (document.getElementById('user') as HTMLInputElement).value = username;
    return;
  }
  if (mine !== run) return;
  const rating = mainRating(games);
  const old = loadProfile(username);
  profile = old ?? {
    username, chesscomRating: rating, puzzleRating: startingRating(rating), levels: [], current: null, solved: [], games: [],
  };
  profile.chesscomRating = rating;
  const known = new Map(profile.games.map((g) => [g.url, g]));
  profile.games = games.flatMap((g) => known.get(g.url) ?? []);
  save();
  const todo = games.filter((g) => !known.has(g.url));
  progress = { done: games.length - todo.length, total: games.length, error: '' };
  selected = null;
  inTraining = false;
  board = new Board();
  panel = h('section', { className: 'sheet' });
  app.replaceChildren(h('main', { className: 'table' }, board.el, panel));
  dashboard();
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
          if (index === 0 && !inTraining && !selected) board.show(fen, g.color, move.join(''), bad ? [[move[1], 'red']] : []);
        });
        if (mine !== run) return;
        profile.games.push({ url: g.url, mistakes });
        profile.games.sort((a, b) => order.indexOf(a.url) - order.indexOf(b.url));
        progress.done++;
        save();
        if (!inTraining) dashboard();
      }
    } finally {
      engine.terminate();
    }
  };
  const results = await Promise.allSettled(Array.from({ length: lanes }, (_, i) => lane(i)));
  if (mine !== run) return;
  if (progress.done < progress.total && results.some((r) => r.status === 'rejected'))
    progress.error = 'הניתוח נעצר לפני הסוף. רענון הדף ימשיך מהמשחק שבו עצרנו.';
  if (!inTraining) {
    if (!selected) showExample(countThemes(allMistakes())[0]?.[0] ?? null);
    else dashboard();
  }
}

function showExample(theme: Theme | null) {
  selected = theme;
  const m = allMistakes().filter((x) => x.theme === theme).sort((a, b) => b.drop - a.drop)[0];
  if (m) board.show(m.fen, m.fen.split(' ')[1] as Color, undefined, [[m.played, 'red'], [m.best, 'green']]);
  dashboard();
}

function dashboard() {
  const mistakes = allMistakes();
  const counts = countThemes(mistakes).sort((a, b) => Number(a[0] === 'other') - Number(b[0] === 'other'));
  const max = Math.max(1, ...counts.map((c) => c[1]));
  const weakest = counts.filter(([t]) => t !== 'other').slice(0, 2).map(([t]) => NAMES[t]);
  const working = progress.done < progress.total && !progress.error;
  const example = selected && mistakes.filter((x) => x.theme === selected).sort((a, b) => b.drop - a.drop)[0];
  const focused = (document.activeElement as HTMLElement | null)?.dataset?.theme;

  setPanel(
    h('header', { className: 'who' },
      h('h1', {}, h('bdi', {}, profile.username)),
      h('button', { className: 'quiet', onclick: () => home() }, 'החלף שחקן')),
    h('dl', { className: 'facts' },
      h('div', {}, h('dt', {}, 'דירוג ב-Chess.com'), h('dd', {}, String(profile.chesscomRating))),
      h('div', {}, h('dt', {}, 'רמת חידות'), h('dd', {}, String(profile.puzzleRating))),
      h('div', {}, h('dt', {}, 'משחקים שנותחו'), h('dd', {}, h('bdi', {}, `${progress.done} / ${progress.total}`)))),
    working && h('progress', { max: progress.total, value: progress.done, 'aria-label': 'התקדמות הניתוח' }),
    progress.error && h('p', { className: 'error', role: 'alert' }, progress.error),
    !storageOk && h('p', { className: 'error' }, 'הדפדפן לא מאפשר שמירה, ולכן ההתקדמות תימחק כשהדף ייסגר.'),
    h('h2', {}, 'על מה הולכות הנקודות'),
    counts.length
      ? h('ul', { className: 'weak' }, ...counts.map(([t, n]) => {
          const b = h('button', { onclick: () => showExample(t) },
            h('span', {}, NAMES[t]),
            h('span', { className: 'bar', style: `--w:${(n / max) * 100}%` }),
            h('span', { className: 'n' }, String(n)));
          b.dataset.theme = t;
          b.setAttribute('aria-pressed', String(t === selected));
          return h('li', {}, b);
        }))
      : h('p', { className: 'note' }, working ? 'הטעויות יופיעו כאן תוך כדי הניתוח.' : 'לא נמצאו טעויות גדולות. האימון יתמקד בטקטיקה בסיסית ברמה שלך.'),
    example && h('p', { className: 'example' },
      'על הלוח: מה שיחקת ', h('b', { className: 'red' }, 'באדום'), ' ומה היה עדיף ', h('b', { className: 'green' }, 'בירוק'), ', מול ',
      h('bdi', {}, example.opponent), '. ', h('a', { href: example.gameUrl, target: '_blank', rel: 'noopener' }, 'למשחק המלא')),
    h('h2', {}, 'השלבים שלך'),
    path(),
    weakest.length > 0 && h('p', { className: 'note' }, `החידות נבחרות לפי החולשות שלך, בעיקר: ${weakest.join(', ')}.`),
    h('button', { className: 'primary big', disabled: !profile.games.length, onclick: play },
      `${profile.current ? 'המשך את' : 'התחל את'} שלב ${levelNumber()}`),
    working && !!profile.games.length && h('p', { className: 'note' }, 'אפשר להתחיל כבר עכשיו. הניתוח ימשיך ברקע.'));
  if (focused) panel.querySelector<HTMLElement>(`[data-theme="${focused}"]`)?.focus();
}

const levelNumber = () => profile.levels.length + 1;

/** The trail of levels: recent ones ticked off, the current one, and what comes next. */
function path(): HTMLElement {
  const now = levelNumber();
  const first = Math.max(1, now - 3);
  return h('ol', { className: 'path', start: first }, ...Array.from({ length: 6 }, (_, i) => {
    const n = first + i;
    const state = n < now ? 'done' : n === now ? 'now' : 'next';
    const li = h('li', { className: state }, h('span', { 'aria-hidden': 'true' }, state === 'done' ? '✓' : String(n)), h('small', {}, `שלב ${n}`));
    li.setAttribute('aria-label', `שלב ${n}, ${{ done: 'הושלם', now: 'השלב הנוכחי', next: 'עדיין נעול' }[state]}`);
    return li;
  }));
}

async function play() {
  inTraining = true;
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
      inTraining = false;
      progress.error = 'מאגר החידות לא נטען. כדאי לבדוק את האינטרנט ולנסות שוב.';
      return dashboard();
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
  const go = h('button', { className: 'primary big', onclick: play }, `התחל את שלב ${n + 1}`);
  setPanel(
    h('header', { className: 'who' }, h('h1', {}, `שלב ${n} הושלם`)),
    path(),
    h('p', { className: 'lead' }, misses ? `פתרת את כל החידות, עם ${misses === 1 ? 'טעות אחת' : `${misses} טעויות`} בדרך.` : 'פתרת את כל החידות בלי אף טעות.'),
    h('p', {}, `תרגלת: ${[...new Set(themes)].map((t) => `${NAMES[t]} (${themes.filter((x) => x === t).length})`).join(', ')}.`),
    h('p', {}, profile.puzzleRating > before
      ? `הרמה עולה מ-${before} ל-${profile.puzzleRating}.`
      : 'הגעת לרמה הגבוהה ביותר במאגר.'),
    go, h('button', { onclick: leave }, 'חזרה לניתוח'));
  go.focus();
}

function puzzle() {
  const p = profile.current!.queue[0];
  const state = new PuzzleRun(p);
  const side = state.chess.turn();
  const turn = side === 'w' ? 'תור הלבן' : 'תור השחור';
  let last = p.lead;
  let token = 0;
  const status = h('p', { className: 'status', role: 'status' });
  const actions = h('div', { className: 'row' });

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
      setTimeout(() => { if (mine === token && panel.contains(status)) ready(); }, 350);
      return;
    }
    status.className = 'status good';
    status.textContent = 'נכון, ממשיכים.';
    afterMove(uci, reply);
  };
  const hint = () => {
    token++;
    state.failed = true;
    board.play(state.chess, side, last, onMove, [[state.expected.slice(0, 2), 'blue']]);
    status.className = 'status';
    status.textContent = `הכלי שצריך לזוז עומד על ${state.expected.slice(0, 2)}.`;
  };
  const reveal = () => {
    const mine = ++token;
    actions.querySelectorAll('button').forEach((b) => ((b as HTMLButtonElement).disabled = true));
    const step = () => {
      if (mine !== token || !panel.contains(status)) return;
      const { move, reply } = state.playSolution();
      last = reply ?? move;
      board.show(state.chess.fen(), side, last);
      state.done ? finish() : setTimeout(step, 800);
    };
    step();
  };

  let marks = tally();
  actions.append(
    h('button', { onclick: hint }, 'רמז'),
    h('button', { onclick: reveal }, 'הצג פתרון'));
  setPanel(
    h('header', { className: 'who' },
      h('h1', {}, `שלב ${levelNumber()}`),
      h('button', { className: 'quiet', onclick: leave }, 'צא מהשלב')),
    marks,
    h('p', { className: 'lead' }, p.source === 'own'
      ? h('span', {}, 'מהמשחק שלך מול ', h('bdi', {}, p.opponent ?? ''), `. ${turn}, מה היה המהלך הנכון?`)
      : `${turn}. מצא את המהלך הטוב ביותר.`),
    status, actions);
  ready();
}

function leave() {
  inTraining = false;
  showExample(selected ?? countThemes(allMistakes())[0]?.[0] ?? null);
}

function tally(): HTMLElement {
  const { done, queue } = profile.current!;
  const total = done + queue.length;
  const el = h('ol', { className: 'tally' }, ...Array.from({ length: total }, (_, i) =>
    h('li', { className: i < done ? 'ok' : i === done ? 'now' : '' }, i < done ? '✓' : String(i + 1))));
  el.setAttribute('aria-label', `נפתרו ${done} מתוך ${total} חידות`);
  return el;
}

home();
