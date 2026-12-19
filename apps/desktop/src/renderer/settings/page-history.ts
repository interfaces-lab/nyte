import type { SettingsSection } from "./sections.ts";

/** The pages Back and Forward return to, nearest last. */
export interface PageHistory {
  readonly back: readonly SettingsSection[];
  readonly forward: readonly SettingsSection[];
}

export const NO_HISTORY: PageHistory = { back: [], forward: [] };

/** The history once `to` opens from `from`: `from` goes on Back, and Forward empties. */
export function visit(
  history: PageHistory,
  from: SettingsSection | undefined,
  to: SettingsSection,
): PageHistory {
  if (from === undefined || from === to) return history;

  return { back: [...history.back, from], forward: [] };
}

/**
 * The page a step Back or Forward from `current` opens and the history after it, or nothing when
 * there is no page that way.
 */
export function step(
  history: PageHistory,
  current: SettingsSection | undefined,
  direction: "back" | "forward",
): { readonly to: SettingsSection; readonly history: PageHistory } | undefined {
  const from = direction === "back" ? history.back : history.forward;
  const to = from.at(-1);

  if (to === undefined) return undefined;
  const rest = from.slice(0, -1);
  const passed = current === undefined ? [] : [current];

  return direction === "back"
    ? { to, history: { back: rest, forward: [...history.forward, ...passed] } }
    : { to, history: { back: [...history.back, ...passed], forward: rest } };
}
