import type { IconName } from "@nyte-ai/ui/icon";
import type { BenchTab } from "../layout/desk.ts";
import type { WorkbenchTab, WorkbenchTabKind } from "./model.ts";

export type OfKind<Kind extends WorkbenchTabKind> = Extract<WorkbenchTab, { readonly kind: Kind }>;

interface Described {
  readonly label: string;
  readonly icon: IconName;
}

interface TabKind<Tab extends WorkbenchTab> extends Described {
  readonly kind: Tab["kind"];
  read(stored: BenchTab): Tab | undefined;
  write(tab: Tab): Pick<BenchTab, "slot" | "refs" | "state">;
  same?(open: Tab, wanted: Tab): boolean;
  name?(tab: Tab): string;
}

const kinds = new Map<string, TabKind<WorkbenchTab>>();

export function defineTabKind<Kind extends WorkbenchTabKind>(
  kind: TabKind<OfKind<Kind>> & { readonly kind: Kind },
): Described {
  kinds.set(kind.kind, kind);

  return kind;
}

const UNSUPPORTED: Described = { label: "Unsupported", icon: "circle-info" };

export function describeKind(kind: string): Described {
  return kinds.get(kind) ?? UNSUPPORTED;
}

export function readTab(stored: BenchTab): WorkbenchTab {
  return kinds.get(stored.kind)?.read(stored) ?? { id: stored.id, kind: "unsupported", stored };
}

export function writeTab(tab: WorkbenchTab): BenchTab {
  if (tab.kind === "unsupported") return tab.stored;

  return { id: tab.id, kind: tab.kind, ...kinds.get(tab.kind)?.write(tab) };
}

export function matchingTab(
  tabs: readonly WorkbenchTab[],
  wanted: WorkbenchTab,
): WorkbenchTab | undefined {
  const kind = kinds.get(wanted.kind);

  return tabs.find((open) => open.kind === wanted.kind && kind?.same?.(open, wanted) !== false);
}

export function workbenchTabLabel(tab: WorkbenchTab): string {
  return kinds.get(tab.kind)?.name?.(tab) ?? describeKind(tab.kind).label;
}
