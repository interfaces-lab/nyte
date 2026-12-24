import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { cardSurface } from "../chrome/pane-chrome.tsx";
import { DebugPanel } from "./debug-panel.tsx";
import { TestsPanel } from "./tests-panel.tsx";

/** The panel under the editor of what the owner runs: tests, or a program under the debugger. */
export function RunsDock({
  shows,
  activePath,
  onSelect,
  onShowLine,
  onClose,
}: {
  readonly shows: "tests" | "debug";
  readonly activePath: string | null;
  readonly onSelect: (path: string, line: number) => void;
  /** Shows a line without taking the cursor there. */
  readonly onShowLine: (path: string, line: number) => void;
  readonly onClose: () => void;
}): ReactElement {
  return (
    <div {...props(cardSurface, styles.dock)}>
      {shows === "tests" ? (
        <TestsPanel onSelect={onSelect} onClose={onClose} />
      ) : (
        <DebugPanel activePath={activePath} onSelect={onShowLine} onClose={onClose} />
      )}
    </div>
  );
}

const styles = create({
  dock: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    height: 220,
    flexShrink: 0,
    minWidth: 0,
    minHeight: 0,
    overflow: "clip",
  },
});
