import { compileSearchQuery } from "@nyte-ai/ui/diffs";
import type { SearchPanelMode, SearchPanelView, SearchSession } from "@nyte-ai/ui/diffs";
import { useState } from "react";
import type { FindTarget, ReplaceTarget } from "../workbench/find-widget.tsx";

interface CodeViewFindSnapshot {
  readonly total: number;
  /** Index of the current match, or undefined before one is picked. */
  readonly current: number | undefined;
  /** A regex query that does not compile, or that only a line break could match. */
  readonly invalid: boolean;
  /** `find` whenever the scope has no edit-mode item to replace in. */
  readonly mode: SearchPanelMode;
  readonly defaultQuery: string;
  /** Bumped each time the CodeView asks the find UI to take focus, as reopening does. */
  readonly focusRevision: number;
  /** False once the session closed, from the find UI or from the CodeView (Escape in the code). */
  readonly open: boolean;
}

/** One opening of a CodeView's find, driven by Nyte's own find widget instead of Pierre's panel. */
export interface CodeViewFind extends FindTarget, ReplaceTarget {
  /** The session's match count, current match and open state, stable until it changes. */
  readonly getSnapshot: () => CodeViewFindSnapshot;
  /** Switches between find and find-and-replace. */
  setMode(mode: SearchPanelMode): void;
  /** Ends the session in the CodeView, which sets the snapshot's `open` to false. */
  close(): void;
}

function codeViewFind(session: SearchSession): {
  readonly find: CodeViewFind;
  readonly view: SearchPanelView;
} {
  const listeners = new Set<() => void>();
  const defaultQuery = session.getSnapshot().text;
  let focusRevision = 0;
  let open = true;

  const read = (): CodeViewFindSnapshot => {
    const state = session.getSnapshot();

    return {
      total: state.matchCount,
      current: state.currentMatchIndex,
      invalid: state.regex && state.text !== "" && compileSearchQuery(state) === undefined,
      mode: state.mode,
      defaultQuery,
      focusRevision,
      open,
    };
  };

  let snapshot = read();

  const publish = (): void => {
    snapshot = read();
    for (const listener of listeners) listener();
  };

  const unsubscribe = session.subscribe(publish);

  const find: CodeViewFind = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    setQuery: (query) => session.setState(query ?? { text: "" }),
    next: () => session.navigate("next"),
    previous: () => session.navigate("previous"),
    setReplaceText: (replaceText) => session.setState({ replaceText }),
    replace: () => session.replace(),
    replaceAll: () => session.replaceAll(),
    setMode: (mode) => session.setState({ mode }),
    close: () => session.close(),
  };

  const view: SearchPanelView = {
    element: document.createElement("div"),
    focus: () => {
      focusRevision += 1;
      publish();
    },
    cleanup: () => {
      open = false;
      unsubscribe();
      publish();
    },
  };

  return { find, view };
}

/**
 * Hands a CodeView's find session to Nyte's find widget. Pass `renderSearchPanel` in the
 * CodeView's `searchOptions`. It keeps one identity across renders. Once the CodeView opens a
 * search, `find` is that session, and it stays after the session closes with `open` set to false.
 */
export function useCodeViewFind(): {
  readonly find: CodeViewFind | undefined;
  readonly renderSearchPanel: (session: SearchSession) => SearchPanelView;
} {
  const [find, setFind] = useState<CodeViewFind>();

  const [renderSearchPanel] = useState(() => (session: SearchSession): SearchPanelView => {
    const opened = codeViewFind(session);
    setFind(opened.find);

    return opened.view;
  });

  return { find, renderSearchPanel };
}
