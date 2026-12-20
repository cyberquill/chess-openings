const KEY = 'co.progress.v1';

interface Progress {
  /** "<openingId>:<lineId>" → times completed without help */
  lines: Record<string, number>;
  /** "<openingId>:<tacticIndex>" → solved */
  tactics: Record<string, true>;
}

function load(): Progress {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? '') as Progress;
    return { lines: p.lines ?? {}, tactics: p.tactics ?? {} };
  } catch {
    return { lines: {}, tactics: {} };
  }
}

let state = load();
const listeners = new Set<() => void>();
const save = () => {
  localStorage.setItem(KEY, JSON.stringify(state));
  listeners.forEach((l) => l());
};

export const progress = {
  lineDone: (o: string, l: string) => (state.lines[`${o}:${l}`] ?? 0) > 0,
  markLine(o: string, l: string) {
    state.lines[`${o}:${l}`] = (state.lines[`${o}:${l}`] ?? 0) + 1;
    save();
  },
  tacticDone: (o: string, i: number) => !!state.tactics[`${o}:${i}`],
  markTactic(o: string, i: number) {
    state.tactics[`${o}:${i}`] = true;
    save();
  },
  /** 0..1 over lines (4) + tactics. */
  openingScore(o: string, lineIds: string[], tacticCount: number): number {
    const total = lineIds.length + tacticCount;
    if (!total) return 0;
    const done = lineIds.filter((l) => this.lineDone(o, l)).length + Array.from({ length: tacticCount }, (_, i) => i).filter((i) => this.tacticDone(o, i)).length;
    return done / total;
  },
  reset() {
    state = { lines: {}, tactics: {} };
    save();
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
