// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { StoreItem } from "@nyte-ai/sdk/server";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { QueuedTray } from "./queued-tray.tsx";
import type { QueuedTrayProps } from "./queued-tray.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const one: StoreItem = { id: "entry_q1", delivery: "queue", text: "One." };
const two: StoreItem = { id: "entry_q2", delivery: "queue", text: "Two." };
const three: StoreItem = { id: "entry_q3", delivery: "queue", text: "Three." };

const mounted: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
});

function mount(props: Partial<QueuedTrayProps> = {}): {
  readonly did: string[];
  readonly show: (next: Partial<QueuedTrayProps>) => void;
} {
  const did: string[] = [];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = (next: Partial<QueuedTrayProps>): void =>
    act(() =>
      root.render(
        <QueuedTray
          items={[one, two, three]}
          enterSteers
          queue={{
            rows: new Map(),
            steer: (item) => did.push(`steer ${item.id}`),
            steerNext: undefined,
            cancel: (item) => did.push(`cancel ${item.id}`),
            move: (item, before) => did.push(`move ${item.id} before ${String(before)}`),
          }}
          onEdit={(item) => did.push(`edit ${item.id}`)}
          onEditBlocked={(reason) => did.push(`blocked: ${reason}`)}
          onReturn={() => did.push("return")}
          {...next}
        />,
      ),
    );

  show(props);
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });

  return { did, show };
}

function primary(item: StoreItem): HTMLElement {
  const found = document.querySelector<HTMLElement>(
    `[data-queue-row="${item.id}"] [data-slot="row-primary"]`,
  );

  if (found === null) throw new Error(`no row ${item.id}`);

  return found;
}

function key(item: StoreItem, init: KeyboardEventInit): void {
  act(() => {
    primary(item).dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    );
  });
}

test("one row is in the tab order, and Up and Down move focus between rows", () => {
  mount();

  expect([one, two, three].map((item) => primary(item).tabIndex)).toEqual([0, -1, -1]);

  act(() => primary(one).focus());
  key(one, { key: "ArrowDown" });
  expect(document.activeElement).toBe(primary(two));
  expect([one, two, three].map((item) => primary(item).tabIndex)).toEqual([-1, 0, -1]);

  key(two, { key: "ArrowUp" });
  key(one, { key: "ArrowUp" });
  expect(document.activeElement).toBe(primary(one));
});

test("a focused row steers on Enter, edits on Space or Right, moves with Alt and the arrows, and is removed with Ctrl+Delete", () => {
  const { did } = mount();

  key(two, { key: "Enter" });
  key(two, { key: " " });
  key(two, { key: "ArrowRight" });
  key(two, { key: "ArrowUp", altKey: true });
  key(two, { key: "ArrowDown", altKey: true });
  key(one, { key: "ArrowUp", altKey: true });
  key(two, { key: "Delete", ctrlKey: true });

  expect(did).toEqual([
    "return",
    "steer entry_q2",
    "edit entry_q2",
    "edit entry_q2",
    "move entry_q2 before entry_q1",
    "move entry_q2 before undefined",
    "return",
    "cancel entry_q2",
  ]);
  expect(primary(two).getAttribute("aria-keyshortcuts")).toBe(
    "ArrowUp ArrowDown Alt+ArrowUp Alt+ArrowDown Enter Space ArrowRight Escape Control+Delete",
  );
  expect(primary(two).getAttribute("aria-description")).toBe(
    "Enter steers. Space or Right Arrow edits. Alt+Up Arrow or Alt+Down Arrow moves. Ctrl+Delete removes. Escape returns to the composer.",
  );
});

test("Escape on a row gives focus back to the composer", () => {
  const { did } = mount();

  key(three, { key: "Escape" });

  expect(did).toEqual(["return"]);
});

test("a row being sent ignores every key but the arrows, and a held key doesn't act twice", () => {
  const { did } = mount({
    queue: {
      rows: new Map([[two.id, { kind: "sending" }]]),
      steer: (item) => did.push(`steer ${item.id}`),
      steerNext: undefined,
      cancel: (item) => did.push(`cancel ${item.id}`),
      move: (item) => did.push(`move ${item.id}`),
    },
  });

  act(() => primary(two).focus());
  key(two, { key: "Enter" });
  key(two, { key: "Delete", ctrlKey: true });
  key(two, { key: "ArrowUp", altKey: true });
  key(one, { key: "Enter", repeat: true });
  key(two, { key: "ArrowDown" });

  expect(did).toEqual([]);
  expect(document.activeElement).toBe(primary(three));
});

test("Space on a row says why it can't open while another message is being edited", () => {
  const { did } = mount({ editingId: one.id, editBlock: "editing" });

  key(two, { key: " " });
  key(one, { key: "Enter" });

  expect(did).toEqual(["blocked: Finish editing the queued message first."]);
});

test("the header counts the messages the watch left out, and the list ends by saying how many", () => {
  mount({ more: 2 });
  const tray = document.querySelector('[data-slot="tray"]');

  expect(tray?.textContent).toContain("5 queued messages · Enter to steer");
  expect(tray?.querySelector('[role="list"]')?.lastElementChild?.textContent).toBe("+2 more");
});

test("the tray stays for its exit when the last message leaves, with that row and out of reach, then goes", async () => {
  const { show } = mount({ items: [one] });

  show({ items: [] });

  expect(document.querySelector("[data-queue-row]")?.textContent).toBe(one.text);
  expect(document.querySelector('[data-slot="tray"] [inert]')).not.toBeNull();

  for (let i = 0; i < 50 && document.querySelector('[data-slot="tray"]') !== null; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }

  expect(document.querySelector('[data-slot="tray"]')).toBeNull();
});
