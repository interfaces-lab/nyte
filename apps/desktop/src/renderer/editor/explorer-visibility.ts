import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { sidePanelWidth } from "../workbench/side-panel.tsx";

const EDITOR_MIN_WIDTH = 700;

export function useExplorerVisibility({
  shown,
  revealRevision,
  revealOpensSidebar,
  sidebarVisible,
  onToggleSidebar,
  onRevealOpened,
}: {
  readonly shown: boolean;
  readonly revealRevision: number;
  readonly revealOpensSidebar: boolean;
  readonly sidebarVisible: boolean;
  readonly onToggleSidebar: () => void;
  readonly onRevealOpened: () => void;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const cramped = useCramped(bodyRef);
  const [choice, setChoice] = useState({ shown: false, revision: revealRevision });
  const insisted = choice.shown || choice.revision !== revealRevision;
  const explorerShown = sidebarVisible && (!cramped || insisted);

  const showSidebar = (): void => {
    if (cramped) setChoice({ shown: true, revision: revealRevision });

    if (!sidebarVisible) onToggleSidebar();
  };

  const toggleSidebar = (): void => {
    if (!explorerShown) {
      showSidebar();

      return;
    }

    setChoice({ shown: false, revision: revealRevision });
    onToggleSidebar();
  };

  const openForReveal = useEffectEvent(() => {
    onRevealOpened();
    if (!sidebarVisible) onToggleSidebar();
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- consumes an explicit Explorer reveal request from the file store
  useEffect(() => {
    if (shown && revealOpensSidebar) openForReveal();
  }, [shown, revealOpensSidebar]);

  return { bodyRef, explorerShown, showSidebar, toggleSidebar };
}

function useCramped(body: RefObject<HTMLElement | null>): boolean {
  const [cramped, setCramped] = useState(false);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- measures the editor body before paint and observes its width and the side panel's
  useLayoutEffect(() => {
    const node = body.current;

    if (node === null) return;

    const measure = (): void => {
      if (node.clientWidth > 0) {
        setCramped(node.clientWidth - sidePanelWidth.get() < EDITOR_MIN_WIDTH);
      }
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    const leave = sidePanelWidth.subscribe(measure);

    return () => {
      observer.disconnect();
      leave();
    };
  }, [body]);

  return cramped;
}
