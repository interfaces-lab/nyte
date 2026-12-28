import { create, props } from "@stylexjs/stylex";
import { createRoot } from "react-dom/client";
import { shell, sidebar } from "../theme/schema.stylex.ts";
import "../theme/tokens.stylex.ts";
import {
  cardPane,
  FloatingPaneHeader,
  PaneActions,
  PaneBody,
  PaneHeader,
  PaneTitle,
} from "./pane-chrome.tsx";

const styles = create({
  pane: { position: "absolute", display: "flex", flexDirection: "column", width: 300, height: 200 },
  second: { insetInlineStart: 320 },
  sash: {
    position: "absolute",
    insetInlineStart: shell.sashOffset,
    width: sidebar.handleWidth,
    marginBlockStart: shell.cardInset,
  },
});

const frame = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

function find(selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector);

  if (found === null) throw new Error(`no ${selector}`);

  return found;
}

function measure() {
  const fixed = find("[data-fixed]");
  const floating = find("[data-floating]");
  const sash = getComputedStyle(find("[data-sash]"));
  const card = getComputedStyle(fixed);

  return {
    radius: card.borderRadius,
    shadowShows: !card.boxShadow.includes("rgba(0, 0, 0, 0)"),
    inset: sash.marginTop,
    sash: `${sash.left} ${sash.width}`,
    topHeader: find('[data-fixed] [data-pane-header=""]').offsetHeight,
    floatingBodyTop:
      find("[data-floating] [data-body]").getBoundingClientRect().top -
      floating.getBoundingClientRect().top,
  };
}

function readFloating() {
  const header = getComputedStyle(find('[data-pane-header="floating"]'));
  const title = getComputedStyle(find('[data-pane-header="floating"] [role="presentation"]'));

  return {
    opacity: header.opacity,
    pointer: header.pointerEvents,
    drags: header.getPropertyValue("-webkit-app-region"),
    pill: Number.parseFloat(title.borderRadius) >= Number.parseFloat(title.height) / 2,
    filled: title.backgroundColor !== "rgba(0, 0, 0, 0)",
  };
}

export async function run(): Promise<string> {
  const root = document.documentElement;

  root.style.setProperty("transition", "none");
  createRoot(document.body.appendChild(document.createElement("div"))).render(
    <>
      <div data-fixed="" {...props(cardPane, styles.pane)}>
        <PaneHeader edge="top">
          <PaneTitle label="Fix resize handle" />
        </PaneHeader>
        <PaneBody />
      </div>
      <div data-floating="" {...props(cardPane, styles.pane, styles.second)}>
        <FloatingPaneHeader edge="top">
          <PaneTitle label="Usage table" />
          <PaneActions>Close</PaneActions>
        </FloatingPaneHeader>
        <PaneBody data-body="" />
        <div data-sash="" {...props(styles.sash)} />
      </div>
    </>,
  );
  await frame();

  const comfortable = measure();
  const hidden = readFloating();

  find("[data-floating]").dispatchEvent(
    new PointerEvent("pointermove", { bubbles: true, clientY: 10 }),
  );
  await frame();
  await new Promise((resolve) => setTimeout(resolve, 400));
  const shown = readFloating();

  root.style.setProperty("--nyte-shell-flush", "1");
  await frame();

  return JSON.stringify({ comfortable, compact: measure(), hidden, shown });
}
