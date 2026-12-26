// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { props } from "@stylexjs/stylex";
import { App } from "./app.tsx";
import { ResizeHandle } from "@nyte-ai/ui/resizable";
import { getShellBridge } from "./lib/shell-bridge.ts";
import { SPLASH_AFTER_MS } from "../shared/splash.ts";
import { createRevealGate, GIVE_UP_MS, WindowReveal } from "./lib/window-reveal.tsx";
import type { RevealGate } from "./lib/window-reveal.tsx";
import { paneHost } from "./chrome/pane-marker.stylex.ts";
import { workbench } from "./workbench/store.ts";
import { trackResources } from "../../test/resource-balance.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

type Away = Extract<ConnectionState, { readonly kind: "away" }>;

const OPEN: ConnectionState = {
  kind: "open",
  server: { id: "server", name: "Studio", version: "1", build: "1", schema: "s" },
  fit: "fits",
};

const loadPanels = () =>
  Promise.all([import("./customize/customize.tsx"), import("./editor/editor-panel.tsx")]);

beforeAll(loadPanels, 60_000);

const mounted: (() => void)[] = [];
const shell = getShellBridge();
let windowRenders = 0;

beforeEach(() => {
  vi.stubGlobal("requestIdleCallback", (callback: () => void) => setTimeout(callback, 0));
  vi.stubGlobal("cancelIdleCallback", (handle: ReturnType<typeof setTimeout>) =>
    clearTimeout(handle),
  );
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  windowRenders = 0;
  Object.assign(window, {
    nyteShell: {
      ...shell,
      get platform() {
        windowRenders += 1;

        return shell.platform;
      },
    },
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  document.body.innerHTML = "";
  delete window.nyteShell;
  vi.useRealTimers();
});

interface WireDesk {
  readonly id: string;
  readonly label: string;
  readonly revision: number;
  readonly tabs: readonly unknown[];
  readonly benches: readonly unknown[];
}

function fakeConnection(
  initial: ConnectionState,
  chats?: readonly ChatsRow[],
  saved: readonly WireDesk[] = [],
  answers: Readonly<Record<string, unknown>> = {},
  deleteChat: (params: object) => Promise<unknown> = () => new Promise(() => undefined),
): {
  readonly connection: Connection;
  readonly set: (next: ConnectionState) => void;
} {
  let state = initial;
  const listeners = new Set<() => void>();
  let desks: readonly WireDesk[] = saved;
  let version = 0;
  const waiters = new Set<() => void>();
  const stub = {
    state: {
      get: () => state,
      subscribe: (listener: () => void) => {
        listeners.add(listener);

        return () => listeners.delete(listener);
      },
    },
    supports: () => true,
    async *watch(method: string, _params: unknown, call?: { signal?: AbortSignal }) {
      let seen = -1;

      if (method === "chats.watch" && chats !== undefined) yield { chats };
      if (Object.hasOwn(answers, method)) yield answers[method];

      while (method === "desks.watch" && call?.signal?.aborted !== true) {
        if (seen !== version) {
          seen = version;
          yield { desks };
        } else {
          await new Promise<void>((resolve) => {
            waiters.add(resolve);
            call?.signal?.addEventListener("abort", () => resolve());
          });
        }
      }

      if (call?.signal?.aborted !== true) {
        await new Promise((resolve) => call?.signal?.addEventListener("abort", resolve));
      }
    },
    call: (method: string, params: { id: string; label: string; tab: string; pane: string }) => {
      if (method === "chats.delete") return deleteChat(params);
      if (method !== "desks.create") return new Promise(() => undefined);
      const desk: WireDesk = {
        id: params.id,
        label: params.label,
        revision: 1,
        tabs: [
          {
            id: params.tab,
            preview: false,
            layout: {
              root: {
                kind: "pane",
                id: params.pane,
                content: { kind: "draft", draft: params.tab },
              },
            },
          },
        ],
        benches: [],
      };

      desks = [desk];
      version += 1;

      for (const wake of waiters) wake();
      waiters.clear();

      return Promise.resolve(desk);
    },
  };

  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the state, watches and calls the window makes.
    connection: stub as unknown as Connection,
    set: (next) =>
      act(() => {
        state = next;
        for (const listener of listeners) listener();
      }),
  };
}

async function settle(): Promise<void> {
  await act(async () => {
    await loadPanels();
    for (let index = 0; index < 20; index += 1) await Promise.resolve();
  });
}

function render(connection: Connection, gate?: RevealGate): void {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      gate === undefined ? (
        <App connection={connection} />
      ) : (
        <WindowReveal gate={gate}>
          <App connection={connection} />
        </WindowReveal>
      ),
    ),
  );
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
}

const banner = (): string | undefined =>
  document.querySelector('main > [role="status"]')?.textContent ?? undefined;

function advance(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function away(reason: string): Away {
  return { kind: "away", reason, since: Date.now(), unstable: false };
}

test("a first dial that opens within 300 ms shows no banner", () => {
  const fake = fakeConnection({ kind: "connecting" });
  render(fake.connection);
  expect(banner()).toBeUndefined();

  advance(300);
  fake.set(OPEN);
  advance(2000);
  expect(banner()).toBeUndefined();
});

test("a loss shows the banner once it has lasted a second, and an open hides it", () => {
  const fake = fakeConnection(OPEN);
  render(fake.connection);
  const lost = away("socket closed");
  fake.set(lost);

  advance(999);
  expect(banner()).toBeUndefined();
  advance(1);
  expect(banner()).toBe("Can’t reach the Nyte server. Reconnecting…");

  fake.set({ ...lost, unstable: true });
  expect(banner()).toBe(
    "Can’t reach the Nyte server. Reconnecting…It answers, then the connection closes.",
  );

  advance(500);
  fake.set(OPEN);
  expect(banner()).toBeUndefined();
});

test("a restart the owner asked for shows no banner", async () => {
  Object.assign(window, {
    nyteShell: { ...getShellBridge(), getServerUpdate: async () => ({ kind: "restarting" }) },
  });

  try {
    const fake = fakeConnection(OPEN);
    render(fake.connection);
    await act(async () => undefined);
    fake.set(away("socket closed"));
    advance(5000);
    expect(banner()).toBeUndefined();
  } finally {
    delete window.nyteShell;
  }
});

test("a refused or closed connection shows at once and says why", () => {
  const fake = fakeConnection(OPEN);
  render(fake.connection);

  fake.set({ kind: "refused", reason: "unpaired", message: "This device isn't paired." });
  expect(banner()).toBe("The Nyte server refused this connection.This device isn't paired.");

  fake.set({ kind: "closed" });
  expect(banner()).toBe("The connection to the Nyte server is closed. Reopen Nyte to reconnect.");
});

test("away states that differ only in reason don't render the window again", () => {
  const fake = fakeConnection(OPEN);
  render(fake.connection);
  const lost = away("first");
  fake.set(lost);
  advance(1000);
  const settled = windowRenders;
  expect(settled).toBeGreaterThan(0);

  for (const reason of ["two", "three", "four", "five", "six"]) fake.set({ ...lost, reason });
  expect(windowRenders).toBe(settled);
  expect(banner()).toBe("Can’t reach the Nyte server. Reconnecting…");
});

test("the chat area stays empty until the window's desk arrives", async () => {
  const fake = fakeConnection(OPEN);
  render(fake.connection);

  expect(document.querySelectorAll("[data-nyte-pane]")).toHaveLength(0);
  expect(document.querySelectorAll('[role="tab"]')).toHaveLength(0);

  await settle();
  expect(document.querySelectorAll("[data-nyte-pane]")).toHaveLength(1);
});

function revealCounter(): {
  readonly gate: RevealGate;
  readonly seen: readonly string[];
  readonly frame: () => void;
} {
  const seen: string[] = [];
  const frames: (() => void)[] = [];
  const gate = createRevealGate({
    show: () => seen.push("show"),
    splash: (state) => seen.push(state),
    now: () => Date.now(),
    nextFrame: (run) => {
      frames.push(run);

      return () => {
        frames.splice(frames.indexOf(run), 1);
      };
    },
  });

  return {
    gate,
    seen,
    frame: () => {
      for (const run of frames.splice(0)) run();
    },
  };
}

const EVERY_FEED = {
  "activity.watch": { records: [] },
  "models.watch": { connected: true, providers: [], default: {}, listings: [], disabled: [] },
  "workspaces.watch": { workspaces: [] },
};

test("the window shows the app a frame after its desk and the feeds its sidebar and composer draw from have come", async () => {
  const fake = fakeConnection(OPEN, [], [], EVERY_FEED);
  const { gate, seen, frame } = revealCounter();
  render(fake.connection, gate);

  frame();
  expect(seen).toEqual([]);

  await settle();
  expect(document.querySelectorAll("[data-nyte-pane]")).toHaveLength(1);
  frame();
  expect(seen).toEqual(["gone", "show"]);
});

test("a feed that never answers shows the splash past the threshold, and the app once the window gives up", async () => {
  const fake = fakeConnection(OPEN, [], [], { "models.watch": EVERY_FEED["models.watch"] });
  const { gate, seen, frame } = revealCounter();
  render(fake.connection, gate);

  await settle();
  frame();
  expect(document.querySelectorAll("[data-nyte-pane]")).toHaveLength(1);
  expect(seen).toEqual([]);

  advance(SPLASH_AFTER_MS);
  expect(seen).toEqual(["shown", "show"]);

  advance(GIVE_UP_MS - SPLASH_AFTER_MS + 1);
  expect(seen).toEqual(["shown", "show", "leaving"]);
});

const paneHosts = (): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>("[data-nyte-pane]"),
];

const paneHeader = (pane: HTMLElement | undefined): HTMLElement | null =>
  pane?.querySelector<HTMLElement>("[data-pane-header]") ?? null;

test("a pane's header carries the title and the pane's actions", async () => {
  const fake = fakeConnection(OPEN);
  render(fake.connection);
  await settle();
  const header = paneHeader(paneHosts()[0]);

  expect(header?.textContent).toBe("New Chat");
  expect(header?.querySelector('[aria-label="Split Right"]')).not.toBeNull();
  expect(header?.querySelector('[aria-label="Split Down"]')).not.toBeNull();
  expect(header?.querySelector('[aria-label="Close Pane"]')).toBeNull();
});

test("the sidebar's head holds only the Nyte | Code switch, and Settings is a row", async () => {
  Object.assign(window, { nyteCode: { open: () => undefined } });
  mounted.push(() => {
    delete window.nyteCode;
  });
  const fake = fakeConnection(OPEN);
  render(fake.connection);
  await settle();
  const head = document.querySelector('[aria-label="Window"]')?.parentElement?.parentElement;

  expect(
    [...(head?.querySelectorAll("button") ?? [])].map((button) => [
      button.getAttribute("aria-label") ?? button.textContent,
      button.getAttribute("aria-pressed"),
    ]),
  ).toEqual([
    ["Nyte", "true"],
    ["Nyte Code", "false"],
  ]);
  const rows = [...document.querySelectorAll<HTMLElement>('aside [data-slot="row-label"]')].map(
    (label) => label.textContent,
  );

  expect(rows).not.toContain("Nyte Code");
  expect(rows).toContain("Settings");
});

const sidebarButton = (label: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>("aside button")].find(
    (button) => button.textContent === label,
  );

test("Customize shows in place of the panes, and its close or New Chat brings them back as they were", async () => {
  const fake = fakeConnection(OPEN);
  render(fake.connection);
  await settle();
  act(() => document.querySelector<HTMLElement>('[aria-label="Split Right"]')?.click());
  expect(paneHosts()).toHaveLength(2);

  act(() => sidebarButton("Customize")?.click());
  await settle();

  expect(paneHosts()).toHaveLength(0);
  expect(document.querySelector("[data-nyte-customize-surface]")).not.toBeNull();

  act(() => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", code: "Tab", ctrlKey: true, bubbles: true }),
    );
  });
  await settle();
  expect(paneHosts()).toHaveLength(0);

  act(() => document.querySelector<HTMLElement>('[aria-label="Close Customize"]')?.click());
  await settle();

  expect(document.querySelector("[data-nyte-customize-surface]")).toBeNull();
  expect(paneHosts().map((pane) => paneHeader(pane)?.textContent)).toEqual([
    "New Chat",
    "New Chat",
  ]);

  act(() => sidebarButton("Customize")?.click());
  await settle();
  act(() => document.querySelector<HTMLElement>('[data-testid="new-chat-button"]')?.click());
  await settle();

  expect(document.querySelector("[data-nyte-customize-surface]")).toBeNull();
  expect(paneHosts()).toHaveLength(2);
});

test("⌘W closes the focused pane while another is left, and does nothing to the last one", async () => {
  let menu: ((command: string) => void) | undefined;
  Object.assign(window, {
    nyteShell: {
      ...window.nyteShell,
      onMenuCommand: (listener: (command: string) => void) => {
        menu = listener;

        return () => undefined;
      },
    },
  });
  const fake = fakeConnection(OPEN);
  render(fake.connection);
  await settle();
  act(() => document.querySelector<HTMLElement>('[aria-label="Split Right"]')?.click());
  expect(paneHosts()).toHaveLength(2);

  act(() => menu?.("close-pane"));
  expect(paneHosts()).toHaveLength(1);

  act(() => menu?.("close-pane"));
  expect(paneHosts()).toHaveLength(1);
  expect(paneHeader(paneHosts()[0])?.textContent).toBe("New Chat");
});

test("each pane of a split is a marked host with a header of its own, and one of them has the focus", async () => {
  const fake = fakeConnection(OPEN);
  render(fake.connection);
  await settle();

  act(() => document.querySelector<HTMLElement>('[aria-label="Split Right"]')?.click());
  const marker = props(paneHost).className ?? "";
  const focused = (): boolean[] => paneHosts().map((pane) => pane.dataset.focused === "true");

  expect(paneHosts().map((pane) => paneHeader(pane)?.textContent)).toEqual([
    "New Chat",
    "New Chat",
  ]);
  expect(marker).not.toBe("");
  expect(paneHosts().every((pane) => pane.classList.contains(marker))).toBe(true);
  expect(
    paneHosts().map((pane) => paneHeader(pane)?.querySelector('[aria-label="Close Pane"]')),
  ).not.toContain(null);
  expect(focused().filter(Boolean)).toHaveLength(1);

  const other = paneHosts().find((pane) => pane.dataset.focused !== "true");

  act(() => {
    other?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    other?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  });
  expect(other?.dataset.focused).toBe("true");
  expect(focused().filter(Boolean)).toHaveLength(1);
});

const CHAT = "Keep pinned chats visible";

let folders = 0;

function folderChat(): ChatsRow {
  folders += 1;

  return {
    id: "chat_folder",
    title: CHAT,
    folder: `/work/press-${String(folders)}`,
    created_at: "2026-12-11T10:00:00Z",
    updated_at: "2026-12-11T14:00:00Z",
    sequence: "1",
    status: "completed",
  };
}

interface Stage {
  readonly focused: string | null | undefined;
  readonly panes: number;
  readonly workbench: boolean;
  readonly rail: string | null | undefined;
}

function stage(): Stage {
  const rail = document.querySelector('nav[aria-label="Workbench navigation"]');

  return {
    focused: paneHosts()
      .find((pane) => pane.dataset.focused === "true")
      ?.getAttribute("aria-label"),
    panes: paneHosts().length,
    workbench: document.querySelector("section[data-nyte-workbench]") !== null,
    rail: rail === null ? null : rail.closest("[data-nyte-pane]")?.getAttribute("aria-label"),
  };
}

function control(pane: string, label: string): HTMLElement {
  const found = paneHosts()
    .find((host) => host.getAttribute("aria-label") === pane)
    ?.querySelector<HTMLElement>(`[aria-label="${label}"]`);

  if (found == null) throw new Error(`No ${label} in ${pane}.`);

  return found;
}

async function splitBesideFolderChat(): Promise<void> {
  const fake = fakeConnection(OPEN, [folderChat()]);
  render(fake.connection);
  await settle();
  openChat(CHAT);
  await settle();
  act(() => control(CHAT, "Split Right").click());
  await settle();
}

function stepFocus(): void {
  act(() => {
    document
      .querySelector("[data-nyte-stage-chat] [data-nyte-layout]")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "F6", bubbles: true }));
  });
}

test("a press on a control of the unfocused pane keeps the workbench and the panes where they are until the release, and the click runs", async () => {
  await splitBesideFolderChat();
  stepFocus();
  act(() => control(CHAT, "Open workbench panel").click());
  const held: Stage = { focused: CHAT, panes: 2, workbench: true, rail: null };

  expect(stage()).toEqual(held);
  const close = control("New Chat", "Close Pane");

  act(() => {
    close.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1 }));
    close.focus();
  });
  expect(stage()).toEqual(held);

  act(() => {
    close.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }));
  });
  expect(stage()).toEqual({ focused: "New Chat", panes: 2, workbench: false, rail: null });

  act(() => close.click());
  expect(stage()).toMatchObject({ focused: CHAT, panes: 1 });
});

test("no sash in a gap between cards draws a rule: the sidebar's, the chat panes' and the workbench card's, at rest and while dragged", async () => {
  await splitBesideFolderChat();
  stepFocus();
  act(() => control(CHAT, "Open workbench panel").click());
  const host = document.body.appendChild(document.createElement("div"));
  const reference = createRoot(host);

  mounted.push(() => act(() => reference.unmount()));
  act(() =>
    reference.render(
      <>
        {(["none", "hover"] as const).map((rule) => (
          <ResizeHandle
            key={rule}
            orientation="vertical"
            label={`reference ${rule}`}
            value={{ now: 0, min: 0, max: 1 }}
            rule={rule}
            onDrag={() => undefined}
            onDragEnd={() => undefined}
            onStep={() => undefined}
          />
        ))}
      </>,
    ),
  );
  const sash = (label: string): HTMLElement => {
    const found = document.querySelector<HTMLElement>(`[role="separator"][aria-label="${label}"]`);

    if (found === null) throw new Error(`No sash ${label}.`);

    return found;
  };
  const bare = new Set(sash("reference none").classList);
  const ruleStyles = [...sash("reference hover").classList].filter((name) => !bare.has(name));
  const ruled = (label: string): boolean =>
    ruleStyles.some((name) => sash(label).classList.contains(name));

  expect(ruleStyles.length).toBeGreaterThan(0);

  for (const label of ["Resize sidebar", "Resize chat panes", "Resize workbench"]) {
    const gap = sash(label);

    expect([label, ruled(label)]).toEqual([label, false]);
    gap.setPointerCapture = () => undefined;
    gap.hasPointerCapture = () => false;
    act(() => {
      gap.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 7 }),
      );
    });
    expect([label, gap.dataset.state, ruled(label)]).toEqual([label, "dragging", false]);
    act(() => {
      gap.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 7 }));
    });
  }
});

test("a press in the unfocused chat leaves the rail out of its card until the release", async () => {
  await splitBesideFolderChat();
  const idle: Stage = { focused: "New Chat", panes: 2, workbench: false, rail: null };

  expect(stage()).toEqual(idle);
  const split = control(CHAT, "Split Down");

  act(() => {
    split.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1 }));
    split.focus();
  });
  expect(stage()).toEqual(idle);

  act(() => {
    split.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }));
  });
  expect(stage()).toEqual({ ...idle, focused: CHAT, rail: CHAT });

  act(() => split.click());
  expect(stage().panes).toBe(3);
});

test("the keyboard moves the focus, and the rail and the workbench with it, at once", async () => {
  await splitBesideFolderChat();
  expect(stage()).toMatchObject({ focused: "New Chat", rail: null });

  stepFocus();
  expect(stage()).toMatchObject({ focused: CHAT, rail: CHAT });

  act(() => control(CHAT, "Open workbench panel").click());
  expect(stage()).toMatchObject({ workbench: true, rail: null });

  act(() => control("New Chat", "Split Right").focus());
  expect(stage()).toMatchObject({ focused: "New Chat", workbench: false, rail: null });

  stepFocus();
  expect(stage()).toMatchObject({ focused: CHAT, workbench: true });
});

test("⌘D splits the tab into two chat panes, each with its own header, and ⌘⇧D splits down", async () => {
  const fake = fakeConnection(OPEN);
  render(fake.connection);
  await settle();
  const press = (shiftKey: boolean): void =>
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "d",
          code: "KeyD",
          metaKey: true,
          ctrlKey: true,
          shiftKey,
          bubbles: true,
        }),
      );
    });

  expect(document.querySelectorAll("[data-nyte-pane]")).toHaveLength(1);
  expect(document.querySelector('[data-nyte-pane] [aria-label="Close Pane"]')).toBeNull();

  press(false);
  expect(document.querySelectorAll("[data-nyte-pane]")).toHaveLength(2);
  expect(document.querySelectorAll('[data-nyte-pane] [aria-label="Close Pane"]')).toHaveLength(2);
  expect(
    document.querySelector('[role="separator"][aria-label="Resize chat panes"]'),
  ).not.toBeNull();

  press(true);
  expect(document.querySelectorAll("[data-nyte-pane]")).toHaveLength(3);
  expect(document.querySelectorAll("[data-nyte-pane][data-focused]")).toHaveLength(1);
});

test("each pane of a split shows its controls, and they act on that pane", async () => {
  const opened: (string | undefined)[] = [];
  Object.assign(window, {
    nyteShell: {
      ...window.nyteShell,
      newWindow: (url?: string) => {
        opened.push(url);

        return Promise.resolve();
      },
    },
  });
  const fake = fakeConnection(OPEN);
  render(fake.connection);
  await settle();
  const control = (pane: HTMLElement | undefined, label: string): HTMLElement | null =>
    pane?.querySelector(`[aria-label="${label}"]`) ?? null;

  act(() => document.querySelector<HTMLElement>('[aria-label="Split Right"]')?.click());
  expect(paneHosts()).toHaveLength(2);
  expect(
    paneHosts().map((pane) =>
      [...pane.querySelectorAll("[aria-label]")]
        .map((node) => node.getAttribute("aria-label"))
        .filter((label) =>
          [
            "Split Right",
            "Split Down",
            "Open in New Window",
            "Maximize Pane",
            "Close Pane",
          ].includes(label ?? ""),
        ),
    ),
  ).toEqual([
    ["Split Right", "Split Down", "Open in New Window", "Maximize Pane", "Close Pane"],
    ["Split Right", "Split Down", "Open in New Window", "Maximize Pane", "Close Pane"],
  ]);

  act(() => control(paneHosts()[0], "Split Down")?.click());
  expect(paneHosts()).toHaveLength(3);

  act(() => control(paneHosts()[0], "Open in New Window")?.click());
  expect(opened).toHaveLength(1);
  expect(paneHosts()).toHaveLength(2);

  act(() => control(paneHosts()[0], "Maximize Pane")?.click());
  const zoomed = paneHosts().find((pane) => control(pane, "Restore Pane"));
  expect(
    ["Split Right", "Split Down", "Open in New Window", "Restore Pane", "Close Pane"].filter(
      (label) => control(zoomed, label),
    ),
  ).toEqual(["Restore Pane", "Close Pane"]);
});

test("a desk an older version left with several tabs shows one layout, its first tab's", async () => {
  const pane = (id: string, chat: string) => ({
    id: `tab_${id}`,
    preview: false,
    layout: { root: { kind: "pane", id: `pane_${id}`, content: { kind: "chat", chat } } },
  });
  const fake = fakeConnection(
    OPEN,
    [folderChat()],
    [
      {
        id: "desk_x",
        label: "Window",
        revision: 4,
        tabs: [pane("a", "chat_folder"), pane("b", "chat_other")],
        benches: [],
      },
    ],
  );

  sessionStorage.setItem("nyte.desktop.window:desk", "desk_x");
  mounted.push(() => sessionStorage.clear());
  render(fake.connection);
  await settle();

  expect(paneHosts().map((host) => host.getAttribute("aria-label"))).toEqual([CHAT]);
});

const IDLE_FEEDS_GO_AFTER_MS = 5 * 60_000 + 1;

const FOLDER_FILES = { "files.watch": { root: "/work", files: ["a.ts"] } };

const OTHER_CHAT = "Fix the pager";

function otherChat(): ChatsRow {
  return {
    ...folderChat(),
    id: "chat_other",
    title: OTHER_CHAT,
    updated_at: "2026-12-11T13:00:00Z",
  };
}

function openChat(title: string): void {
  const row = [...document.querySelectorAll<HTMLElement>('aside [data-slot="row-primary"]')].find(
    (candidate) => candidate.textContent.includes(title),
  );

  act(() => row?.click());
}

async function workTheWindow(connection: Connection): Promise<void> {
  render(connection);
  await settle();
  openChat(OTHER_CHAT);
  await settle();
  openChat(CHAT);
  await settle();
  act(() => control(CHAT, "Split Right").click());
  await settle();
  act(() => control(CHAT, "Open workbench panel").click());
  await settle();
  act(() => document.querySelector<HTMLElement>('[data-testid="new-chat-button"]')?.click());
  await settle();
  act(() => control("New Chat", "Close Pane").click());
  await settle();
  for (const unmount of mounted.splice(0)) unmount();
  document.body.innerHTML = "";
  advance(IDLE_FEEDS_GO_AFTER_MS);
  await settle();
}

test("opening a file from the OS opens the workbench Editor tab on a draft or inside the focused chat", async () => {
  let deliver: ((folder: string, file?: string) => void) | undefined;

  Object.assign(window, {
    nyteShell: {
      ...window.nyteShell,
      onOpenFolder: (listener: (folder: string, file?: string) => void) => {
        deliver = listener;

        return () => {
          if (deliver === listener) deliver = undefined;
        };
      },
    },
  });

  const row = folderChat();
  const chatFolder = row.folder!;
  const draftTarget = `/work/open-file-${String(++folders)}`;
  const draftFile = `${draftTarget}/notes.md`;
  const chatFile = `${chatFolder}/src/index.ts`;
  const fake = fakeConnection(OPEN, [row]);

  mounted.push(() => localStorage.removeItem("nyte:composer:folder:v1"));
  render(fake.connection);
  await settle();

  act(() => deliver?.(draftTarget, draftFile));
  await settle();

  expect(stage()).toMatchObject({ focused: "New Chat", workbench: true });
  expect(workbench.getView(draftTarget).tabs).toMatchObject([{ kind: "file", path: draftFile }]);
  expect(document.querySelector("[data-editor-panel]")).not.toBeNull();

  openChat(CHAT);
  await settle();

  act(() => deliver?.(`${chatFolder}/src`, chatFile));
  await settle();

  expect(stage()).toMatchObject({ focused: CHAT, workbench: true });
  expect(workbench.getView(chatFolder).tabs).toMatchObject([{ kind: "file", path: chatFile }]);
});

test("a window that switches chats, splits, opens the workbench, closes a pane and goes gives back every timer, listener, observer and watch it took", async () => {
  const balance = trackResources();

  try {
    await workTheWindow(
      fakeConnection(OPEN, [folderChat(), otherChat()], [], FOLDER_FILES).connection,
    );
    balance.rebase();
    await workTheWindow(
      balance.watching(
        fakeConnection(OPEN, [folderChat(), otherChat()], [], FOLDER_FILES).connection,
      ),
    );
    balance.expectBalanced();
  } finally {
    balance.restore();
  }
});

const folderJob = {
  records: [
    { id: "job", app: "job", state: "working", title: "pnpm dev", chat: "chat_folder" as const },
  ],
};

test("deleting a chat that works says what it stops first", async () => {
  const deletes: unknown[] = [];
  const answers = { "activity.watch": folderJob };
  const fake = fakeConnection(OPEN, [folderChat()], [], answers, (params) => {
    deletes.push(params);

    return Promise.reject(new ServerError("conflict", "chat chat_folder has run run_1 going"));
  });
  render(fake.connection);
  await settle();
  const press = async (selector: string, label: string): Promise<void> => {
    act(() =>
      [...document.querySelectorAll<HTMLElement>(selector)]
        .findLast((found) => found.textContent === label)
        ?.click(),
    );
    await settle();
    advance(500);
    await settle();
  };

  act(() => {
    document
      .querySelector('[data-testid="chat-row"] button')
      ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  });
  await settle();
  await press('[role="menuitem"]', "Delete Chat…");

  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
    "This stops its agent, subagents and commands",
  );
  await press('[role="alertdialog"] button', "Stop and Delete");
  expect(deletes).toEqual([{ chat: "chat_folder", stop: true }]);
  expect(document.body.textContent).toContain("is still working. Stop each one");
  expect(document.body.textContent).not.toContain("run_1");
});

const TWO_PROJECTS = {
  "activity.watch": { records: [] },
  "models.watch": {
    connected: true,
    default: { model: { provider: "anthropic", id: "main" } },
    listings: [],
    disabled: [],
    providers: [
      {
        id: "anthropic",
        name: "Anthropic",
        kind: "api",
        configured: true,
        sign_in: [],
        accounts: [],
        models: [{ id: "main", name: "Main", context_window: 1000, max_tokens: 100 }],
      },
    ],
  },
  "workspaces.watch": {
    workspaces: [
      { id: "workspace_a", path: "/work/alpha", name: "alpha", exists: true, git: false },
      { id: "workspace_b", path: "/work/beta", name: "beta", exists: true, git: false },
    ],
  },
};

const newChatIn = async (project: string): Promise<void> => {
  act(() => document.querySelector<HTMLElement>(`[aria-label="New Chat in ${project}"]`)?.click());
  await settle();
};

const writeDraft = async (text: string): Promise<void> => {
  const paragraph = document.querySelector('form[data-composer-frame="new-chat"] p');

  if (paragraph === null) throw new Error("no composer paragraph");
  await act(async () => {
    paragraph.textContent = text;
    await vi.advanceTimersByTimeAsync(300);
  });
  await settle();
};

test("Open Folder on a folder that is a project already adds nothing", async () => {
  const picked = { path: "/work/beta" };
  Object.assign(window, {
    nyteShell: { ...getShellBridge(), pickFolder: async () => picked.path },
  });
  const { connection } = fakeConnection(OPEN, [], [], TWO_PROJECTS);
  const added: unknown[] = [];
  Object.assign(connection, {
    call: (method: string, params: unknown) => {
      if (method === "workspaces.add") added.push(params);

      return new Promise(() => undefined);
    },
  });
  const press = hearMenu();
  mounted.push(() => localStorage.clear());
  render(connection);
  await settle();
  const openFolder = async (): Promise<void> => {
    await press("search");
    act(() =>
      [...document.querySelectorAll<HTMLElement>('[role="option"]')]
        .find((option) => option.textContent.includes("Open Folder…"))
        ?.click(),
    );
    await settle();
  };

  await openFolder();
  expect(added).toEqual([]);
  picked.path = "/work/gamma";
  await openFolder();
  expect(added).toMatchObject([{ path: "/work/gamma" }]);
});

test("a draft goes to the project it was written for after another New Chat in another project", async () => {
  const { connection } = fakeConnection(OPEN, [], [], TWO_PROJECTS);
  const starts: unknown[] = [];
  const call = connection.call.bind(connection);
  Object.assign(connection, {
    call: (method: string, params: never) => {
      if (method === "chats.create") starts.push(params);

      return call(method as never, params);
    },
  });
  mounted.push(() => localStorage.clear());
  render(connection);
  await settle();

  await newChatIn("alpha");
  await writeDraft("Fix alpha");
  await newChatIn("beta");
  await writeDraft("Fix beta");

  const listing = document.querySelector("aside")?.textContent ?? "";
  const order = ["alpha", "Fix alpha", "beta", "Fix beta"].map((label) => listing.indexOf(label));

  expect(order).not.toContain(-1);
  expect(order).toEqual(order.toSorted((left, right) => left - right));

  openChat("Fix alpha");
  await settle();
  act(() => document.querySelector<HTMLElement>('[data-testid="send-button"]')?.click());
  await settle();

  expect(starts).toMatchObject([{ folder: "/work/alpha" }]);
});

function hearMenu(): (command: string) => Promise<void> {
  let hear: ((command: string) => void) | undefined;

  Object.assign(window, {
    nyteShell: {
      ...window.nyteShell,
      onMenuCommand: (listener: (command: string) => void) => {
        hear = listener;

        return () => undefined;
      },
    },
  });

  return async (command) => {
    act(() => hear?.(command));
    await settle();
  };
}

async function passFrames(): Promise<void> {
  await act(async () => {
    for (let frame = 0; frame < 3; frame += 1) {
      await new Promise((resolve) => {
        requestAnimationFrame(resolve);
      });
    }
  });
}

test("a chat opened from the sidebar has the keyboard in its composer, and a double click keeps it in the name", async () => {
  const fake = fakeConnection(OPEN, [folderChat()]);

  render(fake.connection);
  await settle();
  const row = document.querySelector<HTMLElement>(
    '[data-testid="chat-row"] [data-slot="row-primary"]',
  );

  if (row === null) throw new Error("no chat row");
  row.focus();
  act(() => row.click());
  await settle();
  await passFrames();
  expect(document.activeElement?.closest("form[data-composer-frame]")).not.toBeNull();

  act(() => row.focus());
  act(() => {
    row.click();
    row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  });
  await settle();
  await passFrames();
  expect(document.activeElement?.getAttribute("aria-label")).toBe(`Rename ${CHAT}`);
});
