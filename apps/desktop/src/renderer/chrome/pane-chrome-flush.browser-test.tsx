import { create, props } from "@stylexjs/stylex";
import { createRoot } from "react-dom/client";
import { layoutStyles } from "../layout/layout.stylex.ts";
import { shell, sidebar } from "../theme/schema.stylex.ts";
import "../theme/tokens.stylex.ts";
import {
  cardPane,
  FloatingPaneHeader,
  PaneActions,
  PaneActionsOverTabs,
  PaneActionsShown,
  PaneBody,
  PaneHeader,
  PaneTitle,
} from "./pane-chrome.tsx";

const styles = create({
  pane: { position: "absolute", display: "flex", flexDirection: "column", width: 300, height: 200 },
  second: { insetInlineStart: 320 },
  below: { insetBlockStart: 220 },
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
    shadowRoom: getComputedStyle(find("[data-nyte-layout]")).overflowClipMargin,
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
  createRoot(document.body.appendChild(document.createElement("div"))).render(
    <>
      <div data-nyte-layout="" {...props(layoutStyles.root)} />
      <div data-fixed="" {...props(cardPane, styles.pane)}>
        <PaneHeader edge="top">
          <PaneTitle label="Fix resize handle" />
        </PaneHeader>
        <PaneBody />
      </div>
      <div data-nyte-pane="tabs" {...props(cardPane, styles.pane, styles.below)}>
        <PaneHeader edge="top">
          <div data-editor-tabs="">app.tsx</div>
          <PaneActionsOverTabs>Split</PaneActionsOverTabs>
        </PaneHeader>
        <PaneBody />
      </div>
      <div data-nyte-pane="shown" {...props(cardPane, styles.pane, styles.second, styles.below)}>
        <PaneHeader edge="top">
          <PaneActionsShown>Split</PaneActionsShown>
        </PaneHeader>
        <PaneBody />
      </div>
      <div data-nyte-pane="" data-floating="" {...props(cardPane, styles.pane, styles.second)}>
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
  const pane = find("[data-floating]");
  const { left, width, top } = pane.getBoundingClientRect();
  const gap = { clientX: left + width / 2, clientY: top + 10 };

  pane.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, ...gap }));
  await frame();
  pane.dispatchEvent(new PointerEvent("pointerleave", gap));
  await frame();
  const overDragRegion = readFloating();

  const title = find('[data-floating] [role="presentation"]');
  title.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
  await frame();
  const overTitle = readFloating().opacity;

  pane.dispatchEvent(new PointerEvent("pointerleave", gap));
  find("[data-fixed]").dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
  await frame();
  const overOtherPane = readFloating().opacity;

  const tabbed = find('[data-nyte-pane="tabs"]');
  const overTabs = (): string =>
    getComputedStyle(find('[data-nyte-pane="tabs"] [data-pane-header] > span')).opacity;
  const box = tabbed.getBoundingClientRect();
  const inHeader = { clientX: box.left + box.width / 2, clientY: box.top + 10 };
  const unfocused = {
    shown: getComputedStyle(find('[data-nyte-pane="shown"] [data-pane-header] > span')).opacity,
    atRest: overTabs(),
    inPane: "",
    overDragRegion: "",
    onTabs: "",
  };

  find('[data-nyte-pane="tabs"] [data-pane-header] + div').dispatchEvent(
    new PointerEvent("pointermove", { bubbles: true }),
  );
  await frame();
  unfocused.inPane = overTabs();
  tabbed.dispatchEvent(new PointerEvent("pointerleave", inHeader));
  await frame();
  unfocused.overDragRegion = overTabs();
  find("[data-editor-tabs]").dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
  await frame();
  unfocused.onTabs = overTabs();

  document.documentElement.style.setProperty("--nyte-shell-flush", "1");
  await frame();

  const compact = measure();

  return JSON.stringify({
    comfortable,
    compact,
    hidden,
    overDragRegion,
    overTitle,
    overOtherPane,
    unfocused,
  });
}
