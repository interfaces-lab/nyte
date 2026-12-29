import { ConfirmDialog, createConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import { Dialog } from "@nyte-ai/ui/dialog";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import "../theme/tokens.stylex.ts";

declare global {
  interface Window {
    readonly rendererKey: (payload: string) => void;
    readonly rendererMouse: (payload: string) => void;
  }
}

/** Exercises the real scroll track and animations in Electron. */
export async function run(): Promise<string> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await centered(root);
    const reason = await bottomSheet(root);
    await sidebar(root);
    await controlledHeight(root);
    return JSON.stringify(reason);
  } finally {
    root.unmount();
    host.remove();
  }
}

async function centered(root: Root) {
  const confirm = createConfirmHandle<string>();
  function render(swipeDirection?: "up") {
    flushSync(() =>
      root.render(
        <Dialog.Root key="form" swipeDirection={swipeDirection}>
          <Dialog.Trigger id="edit">Rename</Dialog.Trigger>
          <Dialog.Popup id="form">
            <Dialog.Title>Rename</Dialog.Title>
            <input aria-label="Name" />
            <ConfirmDialog handle={confirm}>
              {(title) => ({
                title,
                description: "Discard the draft",
                confirmLabel: "Discard",
                onConfirm: () => undefined,
              })}
            </ConfirmDialog>
            <Dialog.Close>Close</Dialog.Close>
          </Dialog.Popup>
        </Dialog.Root>,
      ),
    );
  }

  render();
  element("#edit").click();
  const form = await opened("form");
  const field = form.querySelector("input");
  if (!field) throw new Error("Missing name field");
  await until(() => document.activeElement === field);
  check(!form.closest('[data-slot="dialog-track"]'), "centered forms do not swipe");
  field.value = "Draft";
  render("up");
  check(
    field.isConnected && field.value === "Draft" && document.activeElement === field,
    "placement preserves draft and focus",
  );
  await press("Escape", 27);
  await until(() => !form.isConnected);
  element("#edit").click();
  const card = await opened("form");
  check(card.dataset["swipeDirection"] === "up", "new placement on reopen");
  await until(() => document.activeElement === card);
  confirm.openWithPayload("Discard changes?");
  await until(() => document.activeElement?.textContent === "Cancel");
  const alert = element('[role="alertdialog"]');
  check(!alert.closest('[data-slot="dialog-track"]'), "confirmation stays centered");
  element('[role="alertdialog"] button').click();
  await until(() => !alert.isConnected);
  check(card.isConnected, "confirmation leaves its parent open");
}

async function bottomSheet(root: Root) {
  let reason = "";
  flushSync(() =>
    root.render(
      <Dialog.Root
        placement="bottom"
        snapPoints={[0.5, 1]}
        onOpenChange={(_, details) => {
          reason = details.reason;
        }}
      >
        <Dialog.Trigger id="open">Open</Dialog.Trigger>
        <Dialog.Popup id="parent">
          <Dialog.Handle />
          <Dialog.Title>Branches</Dialog.Title>
          <Dialog.Description>Pick a branch</Dialog.Description>
          <Dialog.Scroll>
            <div style={{ height: "200vh" }}>Branches</div>
          </Dialog.Scroll>
          <Dialog.Root placement="right">
            <Dialog.Trigger id="inspect">Inspect</Dialog.Trigger>
            <Dialog.Popup id="child">
              <Dialog.Title>Details</Dialog.Title>
              <Dialog.Close>Close</Dialog.Close>
            </Dialog.Popup>
          </Dialog.Root>
          <Dialog.Close id="close">Close</Dialog.Close>
        </Dialog.Popup>
      </Dialog.Root>,
    ),
  );
  const trigger = element("#open");
  trigger.focus();
  trigger.click();
  await until(() => document.getElementById("parent") !== null);
  const panel = element("#parent");
  checkSpring(panel);
  const track = slot("track");
  const height = track.scrollHeight;
  await settled(panel);
  check(
    track.scrollHeight === height && height === Math.round(innerHeight * 2.25) + 80,
    "stable scroll range during entry",
  );
  const text = (attr: string) =>
    document.getElementById(panel.getAttribute(attr) ?? "")?.textContent;
  check(
    panel.role === "dialog" &&
      text("aria-labelledby") === "Branches" &&
      text("aria-describedby") === "Pick a branch",
    "dialog labels",
  );
  check(element("#close").getBoundingClientRect().bottom <= innerHeight, "visible footer");
  await resize(panel, track);
  await nested(panel);
  const page = document.documentElement;
  const direction = page.dir;
  page.dir = "rtl";
  try {
    await nested(panel);
  } finally {
    page.dir = direction;
  }
  element("#close").click();
  await until(() => panel.hasAttribute("data-closed") || !panel.isConnected);
  checkSpring(panel);
  await until(() => !panel.isConnected);
  check(document.activeElement === trigger, "restore trigger focus");
  await dismissals(trigger, () => reason);
  return reason;
}

async function resize(panel: HTMLElement, track: HTMLElement) {
  const body = slot("scroll");
  const half = track.scrollTop;
  check(
    atHalf(panel) &&
      half === Math.round(innerHeight * 0.75) + 70 &&
      getComputedStyle(track).scrollSnapType === "y mandatory",
    "half-height snap",
  );
  check(getComputedStyle(body).overflowY === "hidden", "locked list while partial");
  for (const delta of [-innerHeight * 0.36, 80]) {
    const snapped = new Promise<void>((resolve) => {
      track.addEventListener("scrollend", () => resolve(), { once: true });
    });
    wheel(body, delta);
    await until(() => track.scrollTop !== half);
    await snapped;
    check(
      atHalf(panel) &&
        panel.isConnected &&
        !panel.hasAttribute("data-expanded") &&
        body.scrollTop === 0,
      "short movement returns to the same stop",
    );
  }
  wheel(body, innerHeight * 0.4);
  await until(() => panel.hasAttribute("data-expanded"));
  await settled(panel);
  check(
    panel.getBoundingClientRect().top === 0 &&
      track.scrollTop === track.scrollHeight - track.clientHeight,
    "wheel expands sheet",
  );
  slot("handle").focus();
  await press("Home", 36);
  checkSpring(panel);
  check(track.scrollTop === half, "commit the scroll offset before animating");
  await settled(panel);
  check(atHalf(panel), "Home collapses");
  await reverse(panel);
  await press("ArrowUp", 38);
  await settled(panel);
  check(panel.getBoundingClientRect().top === 0, "ArrowUp expands");
  wheel(body, 80);
  await until(() => body.scrollTop > 0);
  body.scrollTop = body.scrollHeight;
  check(
    getComputedStyle(body).overflowY === "auto" && body.scrollTop > 0 && panel.scrollTop === 0,
    "independent list scroll",
  );
}

async function reverse(panel: HTMLElement) {
  await press("End", 35);
  const spring = panel.getAnimations()[0];
  if (spring) {
    spring.pause();
    spring.currentTime = 80;
    check(
      Math.abs((spring.effect?.getComputedTiming().progress ?? 0) - 0.482) < 0.012,
      "spring travel at 80ms",
    );
  }
  const top = panel.getBoundingClientRect().top;
  await press("Home", 36);
  const replacement = panel.getAnimations()[0];
  if (replacement) replacement.currentTime = 0;
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    check(
      top > 0 && top < innerHeight / 2 && Math.abs(panel.getBoundingClientRect().top - top) < 1,
      "continuous spring reversal",
    );
  }
  await settled(panel);
  check(atHalf(panel), "reversal ends at half height");
}

async function nested(parent: HTMLElement) {
  const trigger = element("#inspect");
  trigger.focus();
  trigger.click();
  const child = await opened("child");
  await settled(parent);
  check(
    getComputedStyle(child).direction === getComputedStyle(parent).direction,
    "sidebar direction",
  );
  check(
    getComputedStyle(child.closest('[data-slot="dialog-track"]') ?? child).scrollSnapType ===
      "x mandatory",
    "horizontal snap",
  );
  check(
    child.getBoundingClientRect().right === innerWidth &&
      parent.getBoundingClientRect().width < parent.offsetWidth,
    "stacked sidebar",
  );
  await press("Escape", 27);
  await until(() => !child.isConnected);
  await settled(parent);
  check(
    document.activeElement === trigger &&
      parent.getBoundingClientRect().width === parent.offsetWidth,
    "restore parent scale and focus",
  );
}

async function dismissals(trigger: HTMLElement, reason: () => string) {
  trigger.click();
  const panel = await opened("parent");
  check(atHalf(panel), "reset on reopen");
  const track = slot("track");
  wheel(slot("scroll"), -innerHeight / 2);
  await until(() => !panel.isConnected);
  check(reason() === "swipe", "native dismissal reports swipe");
  check(track.scrollTop === 0 && document.activeElement === trigger, "wheel dismissal");
  trigger.click();
  const next = await opened("parent");
  await handle("tap");
  await settled(next);
  check(next.getBoundingClientRect().top === 0, "handle tap expands");
  await handle("tap");
  await until(() => !next.isConnected);
  trigger.click();
  const dragged = await opened("parent");
  await handle("drag");
  await until(() => !dragged.isConnected);
}

async function sidebar(root: Root) {
  let attempts = 0;
  root.render(
    <Dialog.Root
      key="nonmodal"
      defaultOpen
      modal={false}
      placement="left"
      onOpenChange={(_, details) => {
        if (++attempts === 1) details.cancel();
      }}
    >
      <Dialog.Popup id="panel">
        <Dialog.Title>Panel</Dialog.Title>
      </Dialog.Popup>
    </Dialog.Root>,
  );
  const panel = await opened("panel");
  check(
    panel.getBoundingClientRect().left === 0 &&
      !document.querySelector('[data-slot="dialog-backdrop"]') &&
      document.elementFromPoint(innerWidth - 1, 1)?.closest('[data-slot="dialog-viewport"]') ===
        null,
    "nonmodal pass through",
  );
  const track = slot("track");
  track.scrollLeft = track.scrollWidth;
  await until(() => attempts === 1 && track.scrollLeft === 0);
  await settled(panel);
  check(panel.getBoundingClientRect().left === 0, "restore after veto");
  track.scrollLeft = track.scrollWidth;
  await until(() => !panel.isConnected);
  check(attempts === 2, "native dismissal fires once");
}

async function controlledHeight(root: Root) {
  const requested: (number | string)[] = [];
  root.render(
    <Dialog.Root
      placement="bottom"
      key="controlled"
      defaultOpen
      snapPoints={[0.5, "480px", 1]}
      snapPoint={0.5}
      onSnapPointChange={(point) => requested.push(point)}
    >
      <Dialog.Popup id="controlled">
        <Dialog.Title>Controlled height</Dialog.Title>
        <Dialog.Handle />
      </Dialog.Popup>
    </Dialog.Root>,
  );
  const panel = await opened("controlled");
  const track = slot("track");
  track.scrollTop += 480 - innerHeight / 2;
  await until(() => requested.length > 0);
  await settled(panel);
  check(
    atHalf(panel) && requested.length === 1 && requested[0] === "480px",
    "refused pixel stop restores controlled height",
  );
}

function checkSpring(panel: HTMLElement) {
  const slide = panel.getAnimations()[0]?.effect?.getTiming();
  const fade = document
    .querySelector('[data-slot="dialog-backdrop"]')
    ?.getAnimations()[0]
    ?.effect?.getTiming();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    check(!slide && !fade, "reduced motion skips both animations");
  } else {
    check(
      !!slide?.easing?.startsWith("linear(") &&
        slide.easing === fade?.easing &&
        slide.duration === fade.duration,
      "synchronized spring",
    );
  }
}

function check(condition: boolean, label: string) {
  if (!condition) throw new Error(`Dialog failed: ${label}`);
}

function slot(name: string) {
  return element(`[data-slot="dialog-${name}"]`);
}

function element(selector: string) {
  const node = document.querySelector<HTMLElement>(selector);
  if (!node) throw new Error(`Missing ${selector}`);
  return node;
}

async function opened(id: string) {
  await until(() => document.getElementById(id)?.hasAttribute("data-open") === true);
  const panel = element(`#${id}`);
  await settled(panel);
  return panel;
}

async function until(ready: () => boolean) {
  const end = performance.now() + 3000;
  while (!ready()) {
    if (performance.now() > end) throw new Error(`Dialog never reached ${String(ready)}`);
    await new Promise(requestAnimationFrame);
  }
}

async function settled(panel: HTMLElement) {
  await until(() => !panel.hasAttribute("data-starting-style") && !panel.getAnimations().length);
}

function atHalf(panel: HTMLElement) {
  return Math.abs(panel.getBoundingClientRect().top - innerHeight / 2) < 1;
}

function press(key: string, keyCode: number) {
  return new Promise<void>((resolve) => {
    document.addEventListener("renderer-key-pressed", () => resolve(), { once: true });
    window.rendererKey(JSON.stringify({ key, code: key, keyCode }));
  });
}

function wheel(body: HTMLElement, deltaY: number) {
  const { x, y, width, height } = body.getBoundingClientRect();
  window.rendererMouse(
    JSON.stringify({ type: "mouseWheel", x: x + width / 2, y: y + height / 2, deltaX: 0, deltaY }),
  );
}

async function handle(action: "tap" | "drag") {
  const { left, top, width, height } = slot("handle").getBoundingClientRect();
  const x = left + width / 2,
    y = top + height / 2;
  const send = (type: string, y: number, event: string) =>
    new Promise<void>((resolve) => {
      document.addEventListener(event, () => requestAnimationFrame(() => resolve()), {
        once: true,
        capture: true,
      });
      const buttons = type === "mouseReleased" ? 0 : 1;
      window.rendererMouse(JSON.stringify({ type, x, y, button: "left", buttons, clickCount: 1 }));
    });
  await send("mousePressed", y, "pointerdown");
  if (action === "drag") {
    await send("mouseMoved", y + 3, "pointermove");
    await send("mouseMoved", innerHeight - 5, "pointermove");
    check(
      element("#parent").getBoundingClientRect().top > innerHeight * 0.75,
      "panel follows pointer",
    );
  }
  if (action === "tap") await send("mouseReleased", y, "click");
  else await send("mouseReleased", innerHeight - 5, "pointerup");
}
