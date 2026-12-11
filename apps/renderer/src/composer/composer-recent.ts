import { useSyncExternalStore } from "react";

const MAX_RECENT = 100;

const HALF_LIFE_MS = 7 * 24 * 60 * 60 * 1000;

const NO_RECENT: readonly string[] = [];

export type SuggestionFrecency = Readonly<Record<string, number>>;

const NO_FRECENCY: SuggestionFrecency = {};

const RECENT_KEY = "nyte:composer:recent:v1";
const FRECENCY_KEY = "nyte:composer:frecency:v1";

const listeners = new Set<() => void>();

let recentCache: readonly string[] | undefined;
let frecencyCache: SuggestionFrecency | undefined;

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

function readRecent(): readonly string[] {
  if (recentCache !== undefined) return recentCache;

  if (typeof window === "undefined" || window.localStorage === undefined) {
    return NO_RECENT;
  }

  try {
    const raw = window.localStorage.getItem(RECENT_KEY);

    if (raw === null) {
      recentCache = NO_RECENT;

      return recentCache;
    }
    const parsed: unknown = JSON.parse(raw);

    recentCache =
      Array.isArray(parsed) && parsed.every((entry): entry is string => typeof entry === "string")
        ? parsed
        : NO_RECENT;

    return recentCache;
  } catch {
    recentCache = NO_RECENT;

    return recentCache;
  }
}

function writeRecent(next: readonly string[]): void {
  recentCache = next;

  if (typeof window !== "undefined" && window.localStorage !== undefined) {
    try {
      window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      return;
    }
  }
  emit();
}

function readFrecency(): SuggestionFrecency {
  if (frecencyCache !== undefined) return frecencyCache;

  if (typeof window === "undefined" || window.localStorage === undefined) {
    return NO_FRECENCY;
  }

  try {
    const raw = window.localStorage.getItem(FRECENCY_KEY);

    if (raw === null) {
      frecencyCache = NO_FRECENCY;

      return frecencyCache;
    }
    const parsed: unknown = JSON.parse(raw);

    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      frecencyCache = NO_FRECENCY;

      return frecencyCache;
    }

    const clean: Record<string, number> = {};

    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "number" && Number.isFinite(value)) clean[key] = value;
    }

    frecencyCache = clean;

    return frecencyCache;
  } catch {
    frecencyCache = NO_FRECENCY;

    return frecencyCache;
  }
}

function writeFrecency(next: SuggestionFrecency): void {
  frecencyCache = next;

  if (typeof window !== "undefined" && window.localStorage !== undefined) {
    try {
      window.localStorage.setItem(FRECENCY_KEY, JSON.stringify(next));
    } catch {
      return;
    }
  }
  emit();
}

export function useRecentSuggestions(): readonly string[] {
  return useSyncExternalStore(subscribe, readRecent, () => NO_RECENT);
}

export function useSuggestionFrecency(): SuggestionFrecency {
  return useSyncExternalStore(subscribe, readFrecency, () => NO_FRECENCY);
}

export function rememberSuggestion(id: string): void {
  const current = readRecent();

  if (current[0] !== id) {
    writeRecent([id, ...current.filter((held) => held !== id)].slice(0, MAX_RECENT));
  }
  const halfLives = Date.now() / HALF_LIFE_MS;
  const weights = readFrecency();
  const held = weights[id];
  const weight =
    held === undefined ? halfLives : halfLives + Math.log2(1 + 2 ** (held - halfLives));

  writeFrecency(
    Object.fromEntries(
      Object.entries({ ...weights, [id]: weight })
        .sort((left, right) => right[1] - left[1])
        .slice(0, MAX_RECENT),
    ),
  );
}
