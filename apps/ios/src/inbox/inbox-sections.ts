/** The time sections a list of chats falls into, newest first, with pinned chats ahead of them. */
export type DaySection = "pinned" | "today" | "yesterday" | "week" | "earlier";

export const daySectionTitles = {
  pinned: "Pinned",
  today: "Today",
  yesterday: "Yesterday",
  week: "This week",
  earlier: "Earlier",
} as const satisfies Record<DaySection, string>;

const SECTION_ORDER: readonly DaySection[] = ["pinned", "today", "yesterday", "week", "earlier"];

const WEEK_DAYS = 7;

interface Dated {
  readonly pinned: boolean;
  readonly lastActivityAt: number;
}

/**
 * Splits chats into sections by the local day they were last active, newest first, and skips the
 * empty ones. A pinned chat sits in Pinned whatever its day.
 */
export function groupByDay<T extends Dated>(
  items: readonly T[],
  now: number,
): readonly { readonly section: DaySection; readonly items: readonly T[] }[] {
  const newest = [...items].sort((left, right) => right.lastActivityAt - left.lastActivityAt);
  const today = startOfDay(now, 0);
  const yesterday = startOfDay(now, 1);
  const week = startOfDay(now, WEEK_DAYS - 1);

  const daySection = (item: T): DaySection => {
    if (item.pinned) return "pinned";

    if (item.lastActivityAt >= today) return "today";

    if (item.lastActivityAt >= yesterday) return "yesterday";

    return item.lastActivityAt >= week ? "week" : "earlier";
  };

  return SECTION_ORDER.map((section) => ({
    section,
    items: newest.filter((item) => daySection(item) === section),
  })).filter((group) => group.items.length > 0);
}

function startOfDay(now: number, daysBack: number): number {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() - daysBack);

  return day.getTime();
}

interface Placed {
  readonly workspace: string;
  readonly lastActivityAt: number;
}

/**
 * Splits chats by the workspace they run in. Sections come in the order of their newest chat, and
 * the chats within one newest first.
 */
export function groupByWorkspace<T extends Placed>(
  items: readonly T[],
  {
    resolveWorkspace = (item: T) => item.workspace,
  }: {
    resolveWorkspace?: (item: T) => T["workspace"];
  } = {},
): readonly { readonly workspace: T["workspace"]; readonly items: readonly T[] }[] {
  const newest = [...items].sort((left, right) => right.lastActivityAt - left.lastActivityAt);
  const sections = new Map<T["workspace"], T[]>();

  for (const item of newest) {
    const workspace = resolveWorkspace(item);
    const section = sections.get(workspace);

    if (section === undefined) sections.set(workspace, [item]);
    else section.push(item);
  }

  return [...sections].map(([workspace, chats]) => ({ workspace, items: chats }));
}

/**
 * The pinned chats, newest first, and the rest by workspace as `groupByWorkspace` splits them. A
 * pinned chat shows only under Pinned, so its workspace section leaves it out.
 */
export function groupWithPinned<T extends Placed & Dated>(
  items: readonly T[],
  options: { resolveWorkspace?: (item: T) => T["workspace"] } = {},
): {
  readonly pinned: readonly T[];
  readonly workspaces: readonly {
    readonly workspace: T["workspace"];
    readonly items: readonly T[];
  }[];
} {
  return {
    pinned: items
      .filter((item) => item.pinned)
      .sort((left, right) => right.lastActivityAt - left.lastActivityAt),
    workspaces: groupByWorkspace(
      items.filter((item) => !item.pinned),
      options,
    ),
  };
}
