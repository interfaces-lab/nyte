import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { CARD_GAP, cardPane } from "../chrome/pane-chrome.tsx";
import { PaneLayout } from "../layout/pane-layout.tsx";
import type { Layout } from "../layout/tree.ts";
import { usePersisted } from "../lib/persisted.ts";
import { preferences } from "./appearance-store.ts";
import { initTheme } from "./init-theme.ts";

const styles = create({
  frame: { position: "absolute", display: "flex", width: 800, height: 400 },
});

const LAYOUT: Layout<string> = {
  root: {
    kind: "split",
    id: "split",
    direction: "row",
    children: [
      { node: { kind: "pane", id: "a", content: "a" }, size: 1 },
      { node: { kind: "pane", id: "b", content: "b" }, size: 1 },
    ],
  },
  focus: ["a"],
  zoom: null,
};

const MIN = { width: 100, height: 100 };

function Stage(): ReactElement {
  const gap = CARD_GAP[usePersisted(preferences.paneStyle)];

  return (
    <div {...props(styles.frame)}>
      <PaneLayout
        layout={LAYOUT}
        onAction={() => undefined}
        renderPane={() => null}
        paneLabel={(pane) => pane.id}
        metrics={{ gap, min: MIN }}
        separatorLabel="Resize panes"
        paneStyle={cardPane}
      />
    </div>
  );
}

const frame = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

function pane(id: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[data-nyte-pane="${id}"]`);

  if (found === null) throw new Error(`no pane ${id}`);

  return found;
}

function read() {
  const root = document.documentElement;

  return {
    flush: Number(getComputedStyle(root).getPropertyValue("--nyte-shell-flush")),
    gap: pane("b").getBoundingClientRect().left - pane("a").getBoundingClientRect().right,
    radius: getComputedStyle(pane("a")).borderRadius,
    moving: root.hasAttribute("data-nyte-pane-style-moving"),
  };
}

export async function run(): Promise<string> {
  preferences.paneStyle.set("comfortable");
  initTheme();
  createRoot(document.body.appendChild(document.createElement("div"))).render(<Stage />);
  await frame();
  const comfortable = read();

  try {
    preferences.paneStyle.set("compact");
    await frame();
    const midway = read();
    const between = {
      moving: midway.moving,
      flush: midway.flush > 0 && midway.flush < 1,
      gap: midway.gap > CARD_GAP.compact && midway.gap < CARD_GAP.comfortable,
      paneMoves: pane("b").getAnimations().length > 0,
    };

    await Promise.all(document.getAnimations().map((animation) => animation.finished));
    await frame();

    return JSON.stringify({ comfortable, between, compact: read() });
  } finally {
    preferences.paneStyle.set("comfortable");
  }
}
