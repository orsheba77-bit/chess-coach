export interface Line {
  /** Centipawns for the side to move; mates are folded in as +-10000. */
  cp: number;
  mate: number | null;
  pv: string[];
}

export function parseInfo(text: string): { index: number; line: Line } | null {
  if (!text.startsWith('info ') || / (lower|upper)bound /.test(text)) return null;
  const score = / score (cp|mate) (-?\d+)/.exec(text);
  const pv = / pv (.+)$/.exec(text);
  if (!score || !pv) return null;
  const n = Number(score[2]);
  const mate = score[1] === 'mate' ? n : null;
  return {
    index: Number(/ multipv (\d+)/.exec(text)?.[1] ?? 1) - 1,
    line: { cp: mate === null ? n : n > 0 ? 10000 : -10000, mate, pv: pv[1].trim().split(/\s+/) },
  };
}

/** Lichess's published centipawn-to-win-chance curve, 0..100. */
export const winPercent = (cp: number) => 100 / (1 + Math.exp(-0.00368208 * cp));

export interface Evaluator {
  evaluate(fen: string, nodes: number, lines?: number): Promise<Line[]>;
}

export interface Port {
  postMessage(cmd: string): void;
  onLine(cb: (line: string) => void): void;
  terminate(): void;
}

/** One engine process. Calls must not overlap; use one Engine per task lane. */
export class Engine implements Evaluator {
  private listener: (line: string) => void = () => {};
  private multipv = 1;

  constructor(private port: Port) {
    port.onLine((l) => this.listener(l));
  }

  init(): Promise<void> {
    return new Promise((resolve) => {
      this.listener = (l) => l === 'uciok' && resolve();
      this.port.postMessage('uci');
    });
  }

  evaluate(fen: string, nodes: number, lines = 1): Promise<Line[]> {
    return new Promise((resolve) => {
      const out: Line[] = [];
      this.listener = (l) => {
        const info = parseInfo(l);
        if (info) out[info.index] = info.line;
        else if (l.startsWith('bestmove')) resolve(out.filter(Boolean));
      };
      if (lines !== this.multipv) {
        this.port.postMessage(`setoption name MultiPV value ${lines}`);
        this.multipv = lines;
      }
      this.port.postMessage(`position fen ${fen}`);
      this.port.postMessage(`go nodes ${nodes}`);
    });
  }

  terminate() {
    this.port.terminate();
  }
}

export async function browserEngine(): Promise<Engine> {
  const worker = new Worker(`${import.meta.env.BASE_URL}engine/stockfish.js`);
  const failed = new Promise<never>((_, reject) => {
    worker.onerror = () => reject(new Error('engine failed to load'));
  });
  const engine = new Engine({
    postMessage: (c) => worker.postMessage(c),
    onLine: (cb) => {
      worker.onmessage = (e) => String(e.data).split('\n').forEach((l) => cb(l.trim()));
    },
    terminate: () => worker.terminate(),
  });
  await Promise.race([engine.init(), failed]);
  return engine;
}
