import { Chess } from 'chess.js';
import { uciToMove } from './themes';
import type { Puzzle } from './training';

export type Attempt = 'wrong' | 'continue' | 'solved';

export class PuzzleRun {
  readonly chess: Chess;
  private index = 0;
  /** Set by a wrong move, a hint or showing the solution; the puzzle then counts as missed. */
  failed = false;

  constructor(readonly puzzle: Puzzle) {
    this.chess = new Chess(puzzle.fen);
  }

  get expected(): string {
    return this.puzzle.moves[this.index];
  }
  get done(): boolean {
    return this.index >= this.puzzle.moves.length;
  }

  /** Plays the move if right and returns the opponent's reply, if there is one. */
  attempt(uci: string): { result: Attempt; reply?: string } {
    const move = this.chess.move(uciToMove(uci));
    const played = move.from + move.to + (move.promotion ?? '');
    // Any checkmate solves the puzzle, even if the stored solution mates differently.
    if (this.chess.isCheckmate()) {
      this.index = this.puzzle.moves.length;
      return { result: 'solved' };
    }
    if (played !== this.expected) {
      this.chess.undo();
      this.failed = true;
      return { result: 'wrong' };
    }
    return this.advance();
  }

  playSolution(): { move: string; reply?: string } {
    this.failed = true;
    const move = this.expected;
    this.chess.move(uciToMove(move));
    return { move, reply: this.advance().reply };
  }

  private advance(): { result: Attempt; reply?: string } {
    this.index++;
    if (this.done) return { result: 'solved' };
    const reply = this.expected;
    this.chess.move(uciToMove(reply));
    this.index++;
    return { result: this.done ? 'solved' : 'continue', reply };
  }
}
