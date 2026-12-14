import { useSyncExternalStore } from "react";
import { applyDeskOps } from "../layout/desk.ts";
import type { Bench, Desk, DeskOp } from "../layout/desk.ts";
import type { DeskStore } from "../shell/desk-store.ts";
import { benchView, DEFAULT_PRESENTATION } from "./bench-view.ts";
import type { WorkbenchPresentation } from "./bench-view.ts";
import type { WorkbenchViewKey, WorkbenchViewState } from "./model.ts";
import { NO_MEMORY, storedViews } from "./persistence.ts";
import type { ViewMemory } from "./persistence.ts";
import { planView } from "./view-reducer.ts";
import type { WorkbenchViewAction } from "./view-reducer.ts";

interface WorkbenchSnapshot {
  readonly views: ReadonlyMap<WorkbenchViewKey, WorkbenchViewState>;
}

export interface WorkbenchStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => WorkbenchSnapshot;
  readonly getView: (key: WorkbenchViewKey) => WorkbenchViewState;
  readonly dispatch: (view: WorkbenchViewKey, action: WorkbenchViewAction) => void;
  /**
   * Keeps the folders' arrangements on a desk from now on: each folder's bench there, the local
   * benches moved onto it once it loads. Answers the disconnect, which takes the desk's benches
   * back to local ones.
   */
  readonly connect: (desk: DeskStore) => () => void;
  /** Whether a connected desk holds the folder's tabs, so the server keeps them and not this device. */
  readonly serverHolds: (key: WorkbenchViewKey) => boolean;
}

interface HeldView {
  bench: Bench | undefined;
  readonly text: string | undefined;
  readonly presentation: WorkbenchPresentation;
  readonly view: WorkbenchViewState;
}

const LOCAL_DESK: Desk = Object.freeze({
  id: "local",
  label: "This device",
  revision: 0,
  tabs: [],
  benches: [],
});

function freezeView(view: WorkbenchViewState): WorkbenchViewState {
  return Object.freeze({
    ...view,
    tabs: Object.freeze(view.tabs.map((tab) => Object.freeze(tab))),
  });
}

function samePresentation(left: WorkbenchPresentation, right: WorkbenchPresentation): boolean {
  const sameList = (one: readonly string[], two: readonly string[]): boolean =>
    one.length === two.length && one.every((entry, index) => entry === two[index]);

  return (
    left.active === right.active &&
    left.expanded === right.expanded &&
    left.maximized === right.maximized &&
    left.width.pixels === right.width.pixels &&
    left.file === right.file &&
    left.changes === right.changes &&
    sameList(left.sidebars, right.sidebars) &&
    sameList(left.focus, right.focus)
  );
}

function benchIn(desk: Desk | undefined, folder: string): Bench | undefined {
  return desk?.benches.find((bench) => bench.folder === folder);
}

/**
 * A window's workbench views, one per chat folder. The tabs and their layout are a desk's: the
 * server's once one is connected and loaded, which every device shares, and until then a desk on
 * this device, changed with the same ops. Which tab has the focus, the panel's width and the Changes
 * positions stay on this device; each folder's width and whether it is maximized last in `memory`.
 */
export function createWorkbenchStore(memory: ViewMemory = NO_MEMORY): WorkbenchStore {
  const listeners = new Set<() => void>();
  const local = new Map<WorkbenchViewKey, Desk>();
  const presentations = new Map<WorkbenchViewKey, WorkbenchPresentation>();
  const remembered = new Map<WorkbenchViewKey, WorkbenchPresentation>();
  const held = new Map<WorkbenchViewKey, HeldView>();
  let shared: DeskStore | undefined;
  let snapshot: WorkbenchSnapshot | undefined;
  let dispatching = false;

  const serverDesk = (): Desk | undefined => {
    const state = shared?.getSnapshot();

    return state?.status === "ready" ? state.desk : undefined;
  };

  const findBench = (folder: WorkbenchViewKey): Bench | undefined => {
    const server = serverDesk();

    return benchIn(server ?? local.get(folder), folder);
  };

  const readPresentation = (key: WorkbenchViewKey): WorkbenchPresentation => {
    const known = presentations.get(key) ?? remembered.get(key);

    if (known !== undefined) return known;
    const saved = memory.read(key);

    const presentation =
      saved === undefined
        ? DEFAULT_PRESENTATION
        : { ...DEFAULT_PRESENTATION, width: { pixels: saved.width }, maximized: saved.maximized };

    remembered.set(key, presentation);

    return presentation;
  };

  const getView = (key: WorkbenchViewKey): WorkbenchViewState => {
    const bench = findBench(key);
    const presentation = readPresentation(key);
    const cached = held.get(key);

    if (cached?.presentation === presentation) {
      if (cached.bench === bench) return cached.view;

      if (cached.text === JSON.stringify(bench)) {
        cached.bench = bench;

        return cached.view;
      }
    }

    const view = freezeView(benchView(bench, presentation));

    held.set(key, { bench, text: JSON.stringify(bench), presentation, view });

    return view;
  };

  const notify = (): void => {
    snapshot = undefined;

    for (const listener of listeners) listener();
  };

  const change = (folder: WorkbenchViewKey, ops: readonly DeskOp[]): boolean => {
    if (ops.length === 0) return true;

    if (shared !== undefined && serverDesk() !== undefined) {
      return shared.change(ops);
    }

    const result = applyDeskOps(local.get(folder) ?? LOCAL_DESK, ops);

    if (result.kind === "error") return false;
    local.set(folder, result.desk);

    return true;
  };

  const migrate = (desk: DeskStore): void => {
    const server = serverDesk();

    if (server === undefined) return;

    for (const [folder, mine] of local) {
      local.delete(folder);
      const bench = benchIn(mine, folder);

      if (bench === undefined || bench.tabs.length === 0) continue;

      if ((benchIn(server, folder)?.tabs.length ?? 0) > 0) continue;
      desk.change([{ kind: "bench.open", bench }]);
    }
  };

  return Object.freeze({
    subscribe(listener: () => void) {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    getSnapshot: () => {
      if (snapshot !== undefined) return snapshot;
      const folders = new Set([
        ...local.keys(),
        ...presentations.keys(),
        ...(serverDesk()?.benches.map((bench) => bench.folder) ?? []),
      ]);

      snapshot = Object.freeze({
        views: new Map([...folders].map((folder) => [folder, getView(folder)])),
      });

      return snapshot;
    },
    getView,
    dispatch(key: WorkbenchViewKey, action: WorkbenchViewAction) {
      const presentation = readPresentation(key);
      const plan = planView(
        { folder: key, bench: findBench(key), view: getView(key), presentation },
        action,
      );

      if (plan.ops.length === 0 && samePresentation(plan.presentation, presentation)) return;
      dispatching = true;

      try {
        if (!change(key, plan.ops)) return;
      } finally {
        dispatching = false;
      }

      const next = plan.presentation;

      if (
        next.width.pixels !== presentation.width.pixels ||
        next.maximized !== presentation.maximized
      ) {
        memory.write(key, { width: next.width.pixels, maximized: next.maximized });
      }

      presentations.set(key, next);
      notify();
    },
    connect(desk: DeskStore) {
      shared = desk;
      migrate(desk);

      const stop = desk.subscribe(() => {
        if (dispatching) return;
        migrate(desk);
        notify();
      });

      notify();

      return () => {
        stop();

        if (shared !== desk) return;

        for (const bench of serverDesk()?.benches ?? []) {
          if (bench.tabs.length > 0) local.set(bench.folder, { ...LOCAL_DESK, benches: [bench] });
        }

        shared = undefined;
        notify();
      };
    },
    serverHolds: (key: WorkbenchViewKey) => (benchIn(serverDesk(), key)?.tabs.length ?? 0) > 0,
  });
}

export const workbench = createWorkbenchStore(storedViews);

export function useWorkbenchViewState(key: WorkbenchViewKey): WorkbenchViewState {
  const read = (): WorkbenchViewState => workbench.getView(key);

  return useSyncExternalStore(workbench.subscribe, read, read);
}
