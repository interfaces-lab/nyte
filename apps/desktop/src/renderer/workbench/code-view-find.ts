import { compileSearchQuery } from "@nyte-ai/ui/diffs";
import type { SearchPanelMode, SearchPanelView, SearchSession } from "@nyte-ai/ui/diffs";
import { useState } from "react";
import type { FindTarget, ReplaceTarget } from "./find-widget.tsx";

interface CodeViewFindSnapshot {
  readonly total: number;
  readonly current: number | undefined;
  readonly invalid: boolean;
  readonly mode: SearchPanelMode;
  readonly defaultQuery: string;
  readonly focusRevision: number;
  readonly open: boolean;
}

export interface CodeViewFind extends FindTarget, ReplaceTarget {
  readonly getSnapshot: () => CodeViewFindSnapshot;
  setMode(mode: SearchPanelMode): void;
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
