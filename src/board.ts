import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { Key } from '@lichess-org/chessground/types';
import { Chess } from 'chess.js';
import type { Color } from './chesscom';

const PROMO = [['q', '♛', 'מלכה'], ['r', '♜', 'צריח'], ['b', '♝', 'רץ'], ['n', '♞', 'פרש']];

export class Board {
  readonly el = document.createElement('div');
  private cg: Api;
  private promo = document.createElement('div');

  constructor() {
    this.el.className = 'board';
    this.el.dir = 'ltr';
    const ground = document.createElement('div');
    this.promo.className = 'promo';
    this.promo.hidden = true;
    this.el.append(ground, this.promo);
    // Never set viewOnly: the library rebuilds its DOM on resize or flip and would skip binding events.
    this.cg = Chessground(ground, {
      animation: { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180 },
      premovable: { enabled: false },
      drawable: { enabled: false },
    });
  }

  show(fen: string, side: Color, last?: string, arrows: [uci: string, brush: string][] = []) {
    this.promo.hidden = true;
    // Size measured before the board was on the page is zero, which breaks arrows.
    this.cg.state.dom.bounds.clear();
    const check = new Chess(fen).inCheck();
    this.cg.set({
      fen, orientation: side === 'w' ? 'white' : 'black', check, selected: undefined,
      movable: { free: false, color: undefined, dests: new Map() },
      turnColor: fen.split(' ')[1] === 'w' ? 'white' : 'black',
      lastMove: last ? [last.slice(0, 2) as Key, last.slice(2, 4) as Key] : undefined,
    });
    this.cg.setAutoShapes(arrows.map(([u, brush]) => ({ orig: u.slice(0, 2) as Key, dest: u.length > 2 ? (u.slice(2, 4) as Key) : undefined, brush })));
    // After a flip, a redraw still queued for the replaced DOM can mark the arrows as
    // already drawn. This runs after it and draws them on the live board.
    requestAnimationFrame(() => {
      this.cg.state.drawable.prevSvgHash = '';
      this.cg.state.dom.redrawNow();
    });
  }

  /** Lets the side to move play; `onMove` gets UCI. */
  play(chess: Chess, side: Color, last: string | undefined, onMove: (uci: string) => void, arrows: [string, string][] = []) {
    this.show(chess.fen(), side, last, arrows);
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
