export interface PerfBridge {
  marks(): Record<string, number>;
  keystrokeSamples(): readonly number[];
  reset(): void;
}

declare global {
  interface Window {
    __nytePerf?: PerfBridge;
  }
}

const MAX_KEYSTROKE_SAMPLES = 500;
const recordedMarks = new Map<string, number>();
const samples: number[] = [];

export function markPerf(name: string): void {
  recordedMarks.set(name, performance.now());

  if (typeof performance.mark === "function") {
    performance.mark(name);
  }
}

export function recordKeystrokeSample(ms: number): void {
  if (!Number.isFinite(ms) || ms < 0) return;

  if (samples.length >= MAX_KEYSTROKE_SAMPLES) {
    samples.shift();
  }

  samples.push(ms);
}

export function installPerfBridge(): void {
  if (typeof window === "undefined") return;

  window.__nytePerf = {
    marks: () => Object.fromEntries(recordedMarks),
    keystrokeSamples: () => [...samples],
    reset: () => {
      recordedMarks.clear();
      samples.length = 0;
    },
  };
}
