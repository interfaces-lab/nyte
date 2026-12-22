import type { EditorViewState } from "@nyte-ai/ui/diffs/edit";
import { useSyncExternalStore } from "react";
import { activeEditorFile } from "../workbench/model.ts";
import type { WorkbenchTabId, WorkbenchViewKey, WorkbenchViewState } from "../workbench/model.ts";
import { workspaceFile } from "../workbench/paths.ts";
import { workbench } from "../workbench/store.ts";
import type { WorkbenchStore } from "../workbench/store.ts";
import type { WorkbenchViewAction } from "../workbench/view-reducer.ts";
import type { FileBuffer } from "./file-document.ts";

export type FileTarget =
  | { readonly kind: "position"; readonly line: number; readonly column?: number }
  | {
      readonly kind: "match";
      readonly line: number;
      readonly column: number;
      readonly length: number;
    }
  | {
      readonly kind: "lines";
      readonly lines: { readonly start: number; readonly end: number };
    }
  | { readonly kind: "view"; readonly view: EditorViewState };

interface FileLocation {
  readonly path: string;
  readonly target?: FileTarget;
}

type OpenRequest = FileLocation & { readonly preview?: boolean };

type DocumentHolder = `tab:${WorkbenchTabId}`;

interface HeldDocument {
  readonly buffer: FileBuffer;
  readonly holders: Set<DocumentHolder>;
}

interface FileNavigation {
  readonly target?: FileTarget;
  readonly navigationRevision: number;
}

interface FileState {
  readonly showSource: boolean;
  readonly saving: boolean;
  readonly dirty: boolean;
}

/** One file tab in an Editor view: where the file is, where to put the caret, and its save state. */
export interface FileTab extends FileNavigation, FileState {
  /** The tab was asked to take the keyboard, and its editor hasn't yet. */
  readonly wantsFocus: boolean;
  /** The path relative to the workspace folder, or the full path for a file outside it. */
  readonly displayPath: string;
  /** Whether the file lies outside the workspace folder. */
  readonly external: boolean;
  readonly id: WorkbenchTabId;
  /** The file's absolute path. */
  readonly path: string;
  /** Whether this is the preview tab, which the next file opened as a preview replaces unless it has unsaved edits. */
  readonly preview: boolean;
}

interface FileViewRuntime {
  readonly recent: readonly string[];
  readonly back: readonly FileLocation[];
  readonly forward: readonly FileLocation[];
  readonly closeQueue: readonly WorkbenchTabId[];
  readonly revealPath: string | null;
  readonly revealRevision: number;
}

interface FileTabs {
  readonly recent: readonly string[];
  readonly tabs: readonly FileTab[];
  readonly active: FileTab | undefined;
  readonly pendingClose: FileTab | undefined;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly revealPath: string | undefined;
  readonly revealRevision: number;
}

const EMPTY_VIEW: FileViewRuntime = {
  recent: [],
  back: [],
  forward: [],
  closeQueue: [],
  revealPath: null,
  revealRevision: 0,
};

const CLEAN: FileState = { showSource: false, saving: false, dirty: false };

const HISTORY_LIMIT = 150;

const MERGE_LINES = 4;

function targetLine(target: FileTarget | undefined): number {
  if (target === undefined) return 1;

  switch (target.kind) {
    case "lines":
      return target.lines.start;
    case "view": {
      const primary = target.view.selections?.at(-1);

      if (primary === undefined) return 1;

      return (primary.direction === -1 ? primary.start.line : primary.end.line) + 1;
    }
    default:
      return target.line;
  }
}

function samePlace(first: FileLocation, second: FileLocation): boolean {
  if (first.path !== second.path) return false;

  if (first.target?.kind !== "view" || second.target?.kind !== "view") {
    return targetLine(first.target) === targetLine(second.target);
  }
  const one = first.target.view.selections?.at(-1);
  const two = second.target.view.selections?.at(-1);

  return (
    one?.start.line === two?.start.line &&
    one?.start.character === two?.start.character &&
    one?.end.line === two?.end.line &&
    one?.end.character === two?.end.character
  );
}

function pushPlace(stack: readonly FileLocation[], place: FileLocation): readonly FileLocation[] {
  const last = stack.at(-1);

  const kept =
    last !== undefined &&
    last.path === place.path &&
    Math.abs(targetLine(last.target) - targetLine(place.target)) < MERGE_LINES
      ? stack.slice(0, -1)
      : stack;

  return [...kept, place].slice(-HISTORY_LIMIT);
}

function fileKey(key: WorkbenchViewKey, path: string): string {
  return `${key}\n${path}`;
}

function rekey<Value>(
  map: Map<string, Value>,
  key: WorkbenchViewKey,
  target: (path: string) => string | undefined,
): [string, Value][] {
  const prefix = fileKey(key, "");

  return Array.from(map).flatMap(([held, value]): [string, Value][] => {
    const path = held.startsWith(prefix) ? target(held.slice(prefix.length)) : undefined;

    if (path === undefined) return [];
    map.delete(held);
    map.set(fileKey(key, path), value);

    return [[path, value]];
  });
}

/**
 * Builds the file tabs of every Editor view on top of a workbench store. The workbench store keeps
 * which tabs are open, and this store adds what lives only while the app runs: each tab's caret
 * target, its open document, its unsaved and saving state, and the back and forward history. The
 * app uses one instance, exposed as {@link fileActions} and {@link useFileTabs}.
 */
export function createFileTabStore(store: WorkbenchStore = workbench) {
  const navigations = new Map<WorkbenchTabId, FileNavigation>();
  const pendingFocus = new Set<WorkbenchTabId>();
  const files = new Map<string, FileState>();
  const buffers = new Map<string, HeldDocument>();
  const views = new Map<WorkbenchViewKey, FileViewRuntime>();
  const places = new Map<WorkbenchTabId, () => FileTarget | undefined>();

  const snapshots = new Map<
    WorkbenchViewKey,
    {
      readonly revision: number;
      readonly source: WorkbenchViewState;
      readonly view: FileTabs;
    }
  >();

  const listeners = new Set<() => void>();
  let revision = 0;

  const getRuntimeView = (key: WorkbenchViewKey): FileViewRuntime => views.get(key) ?? EMPTY_VIEW;

  const navigation = (id: WorkbenchTabId): FileNavigation =>
    navigations.get(id) ?? { navigationRevision: 0 };

  const fileState = (key: WorkbenchViewKey, path: string): FileState =>
    files.get(fileKey(key, path)) ?? CLEAN;

  const commit = (key: WorkbenchViewKey, action?: WorkbenchViewAction): void => {
    revision += 1;
    const before = store.getSnapshot();

    if (action !== undefined) store.dispatch(key, action);

    if (store.getSnapshot() !== before) return;

    for (const listener of listeners) listener();
  };

  const fileTabs = (key: WorkbenchViewKey): readonly FileTab[] =>
    store.getView(key).tabs.flatMap((tab) => {
      if (tab.kind !== "file") return [];
      const state = fileState(key, tab.path);

      const inside = workspaceFile(tab.path, [key]);

      return [
        {
          ...navigation(tab.id),
          ...state,
          wantsFocus: pendingFocus.has(tab.id),
          id: tab.id,
          path: tab.path,
          displayPath: inside?.relative ?? tab.path,
          external: inside === undefined,
          preview: tab.preview,
        },
      ];
    });

  const getView = (key: WorkbenchViewKey): FileTabs => {
    const workbenchView = store.getView(key);
    const cached = snapshots.get(key);

    if (cached?.revision === revision && cached.source === workbenchView) return cached.view;
    const current = getRuntimeView(key);
    const tabs = fileTabs(key);
    const selected = activeEditorFile(workbenchView);

    const view = {
      recent: current.recent,
      tabs,
      active: tabs.find((tab) => tab.id === selected?.id),
      pendingClose: current.closeQueue
        .map((id) => tabs.find((tab) => tab.id === id))
        .find((tab) => tab !== undefined),
      canGoBack: current.back.length > 0,
      canGoForward: current.forward.length > 0,
      revealPath: current.revealPath ?? undefined,
      revealRevision: current.revealRevision,
    };

    snapshots.set(key, { revision, source: workbenchView, view });

    return view;
  };

  const tabById = (
    key: WorkbenchViewKey,
    id: WorkbenchTabId | null | undefined,
  ): FileTab | undefined => fileTabs(key).find((tab) => tab.id === id);

  const waitsForSave = (tab: FileTab): boolean => tab.dirty || tab.saving;

  const dequeue = (key: WorkbenchViewKey, id: WorkbenchTabId): void => {
    const current = getRuntimeView(key);

    views.set(key, {
      ...current,
      closeQueue: current.closeQueue.filter((pending) => pending !== id),
    });
  };

  const setFileState = (key: WorkbenchViewKey, path: string, change: Partial<FileState>): void => {
    const current = fileState(key, path);
    const next = { ...current, ...change };

    if (
      next.showSource === current.showSource &&
      next.saving === current.saving &&
      next.dirty === current.dirty
    ) {
      return;
    }

    files.set(fileKey(key, path), next);

    const pinned = next.dirty
      ? fileTabs(key).find((tab) => tab.path === path && tab.preview)
      : undefined;

    commit(
      key,
      pinned === undefined
        ? undefined
        : { kind: "patch", id: pinned.id, change: { kind: "file", patch: { preview: false } } },
    );
  };

  const release = (entry: HeldDocument, holder: DocumentHolder): void => {
    entry.holders.delete(holder);

    if (entry.holders.size > 0) return;

    for (const [held, other] of buffers) if (other === entry) buffers.delete(held);
  };

  const releaseTab = (key: WorkbenchViewKey, id: WorkbenchTabId, path: string): void => {
    const entry = buffers.get(fileKey(key, path));

    if (entry !== undefined) release(entry, `tab:${id}`);
  };

  const holdDocument = (input: {
    readonly view: WorkbenchViewKey;
    readonly path: string;
    readonly holder: DocumentHolder;
    readonly create: () => FileBuffer;
  }) => {
    const key = fileKey(input.view, input.path);
    const entry = buffers.get(key) ?? { buffer: input.create(), holders: new Set() };

    buffers.set(key, entry);
    entry.holders.add(input.holder);

    return { buffer: entry.buffer, release: () => release(entry, input.holder) };
  };

  const remove = (key: WorkbenchViewKey, id: WorkbenchTabId): void => {
    const tab = tabById(key, id);

    if (tab === undefined) return;
    navigations.delete(id);
    pendingFocus.delete(id);
    releaseTab(key, id, tab.path);
    files.delete(fileKey(key, tab.path));
    places.delete(id);
    dequeue(key, id);
    commit(key, { kind: "close", id });
  };

  const advanceCloseQueue = (key: WorkbenchViewKey): void => {
    for (const id of getRuntimeView(key).closeQueue) {
      const tab = tabById(key, id);

      if (tab === undefined) {
        dequeue(key, id);
        continue;
      }

      if (waitsForSave(tab)) return;
      remove(key, id);
    }
  };

  const navigate = (id: WorkbenchTabId, location: FileLocation): void => {
    const previous = navigation(id);

    navigations.set(id, {
      target: location.target,
      navigationRevision: previous.navigationRevision + 1,
    });
  };

  const open = (
    key: WorkbenchViewKey,
    location: OpenRequest,
    next: (current: FileViewRuntime) => FileViewRuntime,
  ): void => {
    const preview = location.preview === true;
    const existing = fileTabs(key).find((tab) => tab.path === location.path);
    const id = existing?.id ?? crypto.randomUUID();

    const replace =
      existing === undefined && preview
        ? fileTabs(key).find((tab) => tab.preview && !tab.dirty && !tab.saving)?.id
        : undefined;

    const replaced = tabById(key, replace);

    if (replaced !== undefined) {
      navigations.delete(replaced.id);
      places.delete(replaced.id);
      releaseTab(key, replaced.id, replaced.path);
      files.delete(fileKey(key, replaced.path));
    }

    navigate(id, location);

    if (location.target !== undefined) {
      const state = fileState(key, location.path);

      files.set(fileKey(key, location.path), { ...state, showSource: true });
    }

    views.set(key, next(getRuntimeView(key)));
    pendingFocus.clear();
    pendingFocus.add(id);
    commit(key, {
      kind: "open-file",
      tab: { id, kind: "file", path: location.path, preview },
      replace,
    });
  };

  const currentPlace = (key: WorkbenchViewKey): FileLocation | undefined => {
    const view = store.getView(key);
    const active = activeEditorFile(view);

    if (active === undefined) return undefined;

    return { path: active.path, target: places.get(active.id)?.() ?? navigation(active.id).target };
  };

  const actions = {
    remember(key: WorkbenchViewKey, path: string): void {
      const current = getRuntimeView(key);

      if (current.recent[0] === path) return;
      views.set(key, {
        ...current,
        recent: [path, ...current.recent.filter((held) => held !== path)],
      });
      commit(key);
    },
    open(key: WorkbenchViewKey, location: OpenRequest): void {
      const here = currentPlace(key);

      open(key, location, (current) =>
        here === undefined || samePlace(here, location)
          ? current
          : { ...current, back: pushPlace(current.back, here), forward: [] },
      );
    },
    shownPlace(
      key: WorkbenchViewKey,
    ): { readonly path: string; readonly line: number } | undefined {
      const view = store.getView(key);
      const active = view.tabs.find((tab) => tab.id === view.active);

      if (!view.expanded || active?.kind !== "file") return undefined;

      return {
        path: active.path,
        line: targetLine(places.get(active.id)?.() ?? navigation(active.id).target),
      };
    },
    track(id: WorkbenchTabId, read: () => FileTarget | undefined): () => void {
      places.set(id, read);

      return () => {
        if (places.get(id) === read) places.delete(id);
      };
    },
    focusActive(key: WorkbenchViewKey): void {
      const active = activeEditorFile(store.getView(key));

      pendingFocus.clear();

      if (active === undefined) return;
      pendingFocus.add(active.id);
      commit(key);
    },
    takeFocus(id: WorkbenchTabId): boolean {
      return pendingFocus.delete(id);
    },
    reveal(key: WorkbenchViewKey, displayPath: string): void {
      const current = getRuntimeView(key);
      views.set(key, {
        ...current,
        revealPath: displayPath,
        revealRevision: current.revealRevision + 1,
      });
      const active = getView(key).active;

      commit(
        key,
        active === undefined
          ? { kind: "open", tab: { id: crypto.randomUUID(), kind: "editor" }, activate: true }
          : { kind: "activate", id: active.id },
      );
    },
    close(key: WorkbenchViewKey, id: WorkbenchTabId): boolean {
      const tab = tabById(key, id);

      if (tab === undefined) return true;

      if (waitsForSave(tab)) {
        const current = getRuntimeView(key);

        if (!current.closeQueue.includes(tab.id)) {
          views.set(key, { ...current, closeQueue: [...current.closeQueue, tab.id] });
          commit(key);
        }

        return false;
      }

      remove(key, tab.id);

      return true;
    },
    cancelClose(key: WorkbenchViewKey): void {
      const current = getRuntimeView(key);

      if (current.closeQueue.length === 0) return;
      views.set(key, { ...current, closeQueue: [] });
      commit(key);
    },
    discardClose(key: WorkbenchViewKey): void {
      const pending = getView(key).pendingClose;

      if (pending === undefined || pending.saving) return;
      remove(key, pending.id);
      advanceCloseQueue(key);
    },
    buffer(key: WorkbenchViewKey, path: string): FileBuffer | undefined {
      return buffers.get(fileKey(key, path))?.buffer;
    },
    holds(key: WorkbenchViewKey, id: WorkbenchTabId): boolean {
      return store.getView(key).tabs.some((tab) => tab.id === id);
    },
    setShowSource(key: WorkbenchViewKey, path: string, showSource: boolean): void {
      setFileState(key, path, { showSource });
    },
    toggleSource(key: WorkbenchViewKey, path: string): void {
      setFileState(key, path, { showSource: !fileState(key, path).showSource });
    },
    setSaving(key: WorkbenchViewKey, path: string, saving: boolean): void {
      setFileState(key, path, { saving });
      advanceCloseQueue(key);
    },
    setDirty(key: WorkbenchViewKey, path: string, dirty: boolean): void {
      setFileState(key, path, { dirty });
      advanceCloseQueue(key);
    },
    pin(key: WorkbenchViewKey, id: WorkbenchTabId): void {
      const tab = tabById(key, id);

      if (tab?.preview === true) {
        store.dispatch(key, {
          kind: "patch",
          id: tab.id,
          change: { kind: "file", patch: { preview: false } },
        });
      }
    },
    moved(
      key: WorkbenchViewKey,
      moves: readonly { readonly from: string; readonly to: string }[],
    ): void {
      const target = (path: string): string | undefined =>
        moves.flatMap((move) =>
          path === move.from
            ? [move.to]
            : path.startsWith(`${move.from}/`)
              ? [`${move.to}${path.slice(move.from.length)}`]
              : [],
        )[0];

      const current = getRuntimeView(key);

      const retarget = (location: FileLocation): FileLocation => ({
        ...location,
        path: target(location.path) ?? location.path,
      });

      views.set(key, {
        ...current,
        recent: [...new Set(current.recent.map((path) => target(path) ?? path))],
        back: current.back.map(retarget),
        forward: current.forward.map(retarget),
      });

      rekey(files, key, target);

      for (const [path, entry] of rekey(buffers, key, target)) entry.buffer.move(path);

      for (const tab of fileTabs(key)) {
        const path = target(tab.path);

        if (path === undefined) continue;
        store.dispatch(key, {
          kind: "patch",
          id: tab.id,
          change: { kind: "file", patch: { path } },
        });
      }

      commit(key);
    },
    back(key: WorkbenchViewKey): void {
      const location = getRuntimeView(key).back.at(-1);

      if (location === undefined) return;
      const here = currentPlace(key);

      open(key, location, (current) => ({
        ...current,
        back: current.back.slice(0, -1),
        forward: here === undefined ? current.forward : [...current.forward, here],
      }));
    },
    forward(key: WorkbenchViewKey): void {
      const here = currentPlace(key);
      const stack = getRuntimeView(key).forward;
      const skipped = stack.findLastIndex(
        (location) => here === undefined || !samePlace(here, location),
      );
      const location = stack[skipped];

      if (location === undefined) return;
      open(key, location, (current) => ({
        ...current,
        back: here === undefined ? current.back : pushPlace(current.back, here),
        forward: current.forward.slice(0, skipped),
      }));
    },
  };

  return {
    getView,
    holdDocument,
    unsaved: (): boolean => [...files.values()].some((file) => file.dirty || file.saving),
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);

      const unsubscribe = store.subscribe(listener);

      return () => {
        listeners.delete(listener);
        unsubscribe();
      };
    },
    actions,
  };
}

const fileStore = createFileTabStore();

export const fileActions = fileStore.actions;

export const holdDocument = fileStore.holdDocument;

/** Whether any open file has text that isn't on disk, or is being saved. */
export const hasUnsavedFiles = fileStore.unsaved;

/** Calls the listener after every change to the open files. Returns a function that unsubscribes. */
export const subscribeFiles = fileStore.subscribe;

export function useFileTabs(viewKey: WorkbenchViewKey): FileTabs {
  const view = (): FileTabs => fileStore.getView(viewKey);

  return useSyncExternalStore(fileStore.subscribe, view, view);
}
