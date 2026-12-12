import { useSyncExternalStore } from "react";
import { DEFAULT_VIEW } from "./model.ts";
import type { WorkbenchViewKey, WorkbenchViewState } from "./model.ts";
import { reduceView } from "./view-reducer.ts";
import type { WorkbenchViewAction } from "./view-reducer.ts";

interface WorkbenchSnapshot {
  readonly views: ReadonlyMap<WorkbenchViewKey, WorkbenchViewState>;
}

export interface WorkbenchStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => WorkbenchSnapshot;
  readonly getView: (key: WorkbenchViewKey) => WorkbenchViewState;
  readonly dispatch: (view: WorkbenchViewKey, action: WorkbenchViewAction) => void;
}

function freezeView(view: WorkbenchViewState): WorkbenchViewState {
  return Object.freeze({
    ...view,
    tabs: Object.freeze(view.tabs.map((tab) => Object.freeze(tab))),
  });
}

/** A window's workbench views, one per chat folder. They last as long as the window. */
export function createWorkbenchStore(): WorkbenchStore {
  const listeners = new Set<() => void>();
  let snapshot: WorkbenchSnapshot = Object.freeze({ views: new Map() });

  const getView = (key: WorkbenchViewKey): WorkbenchViewState =>
    snapshot.views.get(key) ?? DEFAULT_VIEW;

  const write = (views: ReadonlyMap<WorkbenchViewKey, WorkbenchViewState>): void => {
    snapshot = Object.freeze({ views });

    for (const listener of listeners) listener();
  };

  return Object.freeze({
    subscribe(listener: () => void) {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    getView,
    dispatch(key: WorkbenchViewKey, action: WorkbenchViewAction) {
      const current = getView(key);
      const next = reduceView(current, action);

      if (next === current) return;
      write(new Map(snapshot.views).set(key, freezeView(next)));
    },
  });
}

export const workbench = createWorkbenchStore();

export function useWorkbenchViewState(key: WorkbenchViewKey): WorkbenchViewState {
  const read = (): WorkbenchViewState => workbench.getView(key);

  return useSyncExternalStore(workbench.subscribe, read, read);
}
