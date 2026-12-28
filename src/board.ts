import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { Key } from '@lichess-org/chessground/types';
import { Chess } from 'chess.js';
import type { Color } from './chesscom';
import { markSvg, squareAt, toggleMark, type Mark, type Tint } from './marks';

const PROMO = [['q', '♛', 'מלכה'], ['r', '♜', 'צריח'], ['b', '♝', 'רץ'], ['n', '♞', 'פרש']];

export class Board {
  readonly el = document.createElement('div');
  private cg: Api;
  private promo = document.createElement('div');
  private layer = document.createElement('div');
  private side: Color = 'w';
  /** Marks the app puts on the board; the player's own are kept apart so a click can clear them. */
  private fixed: Mark[] = [];
  private drawn: Mark[] = [];
  private pending: Mark | null = null;

  constructor() {
    this.el.className = 'board';
    this.el.dir = 'ltr';
    const ground = document.createElement('div');
    this.promo.className = 'promo';
    this.promo.hidden = true;
    this.layer.className = 'marks';
    this.el.append(ground, this.layer, this.promo);
    this.listen();
    // Never set viewOnly: the library rebuilds its DOM on resize or flip and would skip binding events.
    this.cg = Chessground(ground, {
      animation: { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180 },
      premovable: { enabled: false },
      drawable: { enabled: false },
    });
  }

  show(fen: string, side: Color, last?: string, marks: Mark[] = []) {
    this.promo.hidden = true;
    this.side = side;
    this.fixed = marks;
    this.drawn = [];
    this.pending = null;
    // Size measured before the board was on the page is zero.
    this.cg.state.dom.bounds.clear();
    this.cg.set({
      fen, orientation: side === 'w' ? 'white' : 'black', check: new Chess(fen).inCheck(), selected: undefined,
      movable: { free: false, color: undefined, dests: new Map() },
      turnColor: fen.split(' ')[1] === 'w' ? 'white' : 'black',
      lastMove: last ? [last.slice(0, 2) as Key, last.slice(2, 4) as Key] : undefined,
    });
    this.paint();
  }

  /** Touch screens have no right button, so there a finger draws while this is on. */
  get drawing(): boolean {
    return this.el.classList.contains('drawing');
  }
  set drawing(on: boolean) {
    this.el.classList.toggle('drawing', on);
  }

  private paint() {
    const all = [...this.fixed, ...this.drawn, ...(this.pending ? [this.pending] : [])];
    // Squares go under arrows.
    all.sort((a, b) => Number(!!a.to) - Number(!!b.to));
    this.layer.innerHTML = `<svg viewBox="0 0 8 8" aria-hidden="true">${all.map((m) => markSvg(m, this.side)).join('')}</svg>`;
  }

  /** Right-drag draws an arrow, right-click marks a square, any normal click clears. */
  private listen() {
    const at = (e: PointerEvent) => {
      const r = this.layer.getBoundingClientRect();
      return squareAt((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, this.side);
    };
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
    this.el.addEventListener('pointerdown', (e) => {
      if (e.button !== 2 && !this.drawing) {
        if (this.drawn.length) { this.drawn = []; this.paint(); }
        return;
      }
      const from = at(e);
      if (!from || !e.isPrimary) return;
      this.el.setPointerCapture(e.pointerId);
      const tint: Tint | null = e.shiftKey ? 'green' : e.ctrlKey ? 'red' : e.altKey ? 'blue' : null;
      this.pending = { from, tint: tint ?? 'red' };
      const plain = tint ?? 'orange';
      const move = (m: PointerEvent) => {
        if (!this.pending) return;
        const to = at(m);
        const arrow = to && to !== from;
        this.pending = arrow ? { from, to, tint: plain } : { from, tint: tint ?? 'red' };
        this.paint();
      };
      const stop = (m: PointerEvent) => {
        this.el.removeEventListener('pointermove', move);
        this.el.removeEventListener('pointerup', stop);
        this.el.removeEventListener('pointercancel', stop);
        const mark = this.pending;
        this.pending = null;
        // Letting go outside the board cancels.
        if (mark && m.type === 'pointerup' && at(m)) this.drawn = toggleMark(this.drawn, mark);
        this.paint();
      };
      this.el.addEventListener('pointermove', move);
      this.el.addEventListener('pointerup', stop);
      this.el.addEventListener('pointercancel', stop);
      this.paint();
    });
  }

  /** Lets the side to move play; `onMove` gets UCI. */
  play(chess: Chess, side: Color, last: string | undefined, onMove: (uci: string) => void, marks: Mark[] = []) {
    this.show(chess.fen(), side, last, marks);
    const moves = chess.moves({ verbose: true });
    const dests = new Map<Key, Key[]>();
    for (const m of moves) dests.set(m.from, [...(dests.get(m.from) ?? []), m.to]);
    const color = chess.turn() === 'w' ? 'white' : 'black';
    this.cg.set({
      turnColor: color,
      movable: {
        free: false, color, dests, showDests: true,
        events: {
          after: (from, to) => {
            if (!moves.some((m) => m.from === from && m.to === to && m.promotion)) return onMove(from + to);
            this.askPromotion((p) => onMove(from + to + p));
          },
        },
      },
    });
  }

  private askPromotion(done: (p: string) => void) {
    this.promo.replaceChildren(...PROMO.map(([code, glyph, name]) => {
      const b = document.createElement('button');
      b.textContent = glyph;
      b.setAttribute('aria-label', name);
      b.onclick = () => { this.promo.hidden = true; done(code); };
      return b;
    }));
    this.promo.hidden = false;
    this.promo.querySelector('button')!.focus();
  }
}
