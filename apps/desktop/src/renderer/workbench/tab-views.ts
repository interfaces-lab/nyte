import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRunView, IdChat } from "@nyte-ai/sdk/server";
import { createElement, useSyncExternalStore } from "react";
import type { ComponentType, ReactElement, RefObject } from "react";
import { listenerSet } from "../lib/listener-set.ts";
import { workbenchTabLabel } from "./kinds.ts";
import type { OfKind } from "./kinds.ts";
import type { WorkbenchTab, WorkbenchTabKind, WorkbenchViewKey } from "./model.ts";
import { workbench } from "./store.ts";
import type { SelectedWorkspace } from "./workbench-workspace.tsx";

export interface TabPanelProps<Tab extends WorkbenchTab = WorkbenchTab> {
  readonly tab: Tab;
  readonly viewKey: WorkbenchViewKey;
  readonly connection: Connection;
  readonly workspace: SelectedWorkspace;
  readonly visible: boolean;
  readonly sidebarVisible: boolean;
  readonly chat: IdChat | undefined;
  readonly runs: readonly ChatsRunView[] | undefined;
  readonly onToggleSidebar: () => void;
}

export interface TabFacts {
  readonly title?: string;
  readonly agent?: boolean;
  readonly rename?: (title: string) => void;
  readonly refresh?: () => void;
}

export interface TabLaunch {
  readonly repeats: boolean;
  readonly offered?: () => boolean;
  readonly open: (view: WorkbenchViewKey) => void;
}

export interface TabDialogProps {
  readonly viewKey: WorkbenchViewKey;
  readonly finalFocus: RefObject<HTMLButtonElement | null>;
  readonly onClosed: () => void;
}

interface TabMarkProps<Tab extends WorkbenchTab> {
  readonly tab: Tab;
  readonly chat: IdChat | undefined;
}

interface TabView<Tab extends WorkbenchTab> {
  readonly kind: Tab["kind"];
  readonly Dialog?: ComponentType<TabDialogProps>;
  readonly launch?: TabLaunch;
  Panel(this: void, props: TabPanelProps<Tab>): ReactElement | null;
  Mark?(this: void, props: TabMarkProps<Tab>): ReactElement | null;
  subscribe?(listener: () => void): () => void;
  name?(tab: Tab): string | undefined;
  facts?(tab: Tab, label: string): TabFacts;
  press?(tab: Tab): void;
  close?(view: WorkbenchViewKey, tab: Tab): Promise<boolean>;
  hold?(view: WorkbenchViewKey, connection: Connection): () => void;
  onKey?(view: WorkbenchViewKey, event: KeyboardEvent): boolean;
}

const views = new Map<string, TabView<WorkbenchTab>>();

const changes = listenerSet();

let version = 0;

export function defineTabView<Kind extends WorkbenchTabKind>(
  view: TabView<OfKind<Kind>> & { readonly kind: Kind },
): void {
  views.set(view.kind, view);
  view.subscribe?.(() => {
    version += 1;
    changes.notify();
  });
}

export function useTabNames(): (tab: WorkbenchTab) => string {
  useSyncExternalStore(
    changes.subscribe,
    () => version,
    () => version,
  );

  return (tab) => views.get(tab.kind)?.name?.(tab) ?? workbenchTabLabel(tab);
}

export function tabFacts(tab: WorkbenchTab, label: string): TabFacts {
  return views.get(tab.kind)?.facts?.(tab, label) ?? {};
}

export function TabPanel(props: TabPanelProps): ReactElement | null {
  const view = views.get(props.tab.kind);

  return view === undefined ? null : createElement(view.Panel, props);
}

export function TabMark(props: TabMarkProps<WorkbenchTab>): ReactElement | null {
  const view = views.get(props.tab.kind);

  return view?.Mark === undefined ? null : createElement(view.Mark, props);
}

export function pressTab(tab: WorkbenchTab): void {
  views.get(tab.kind)?.press?.(tab);
}

export async function closeTab(view: WorkbenchViewKey, id: string): Promise<boolean> {
  const tab = workbench.getView(view).tabs.find((candidate) => candidate.id === id);
  const kind = tab && views.get(tab.kind);

  if (tab !== undefined && kind?.close !== undefined) return kind.close(view, tab);
  workbench.dispatch(view, { kind: "close", id });

  return true;
}

export function launchKinds(): readonly string[] {
  return [...views.values()].flatMap(({ kind, launch }) =>
    launch === undefined || launch.offered?.() === false ? [] : [kind],
  );
}

export function repeats(kind: string): boolean {
  return views.get(kind)?.launch?.repeats === true;
}

export function launch(view: WorkbenchViewKey, kind: string): void {
  views.get(kind)?.launch?.open(view);
}

export function holdTabs(view: WorkbenchViewKey, connection: Connection): () => void {
  const releases = [...views.values()].map((each) => each.hold?.(view, connection));

  return () => {
    for (const release of releases) release?.();
  };
}

export function pressTabKey(view: WorkbenchViewKey, event: KeyboardEvent): boolean {
  return [...views.values()].some((each) => each.onKey?.(view, event) === true);
}

export function tabDialogs(): readonly (readonly [string, ComponentType<TabDialogProps>])[] {
  return [...views.values()].flatMap(({ kind, Dialog }) =>
    Dialog === undefined ? [] : [[kind, Dialog] as const],
  );
}
