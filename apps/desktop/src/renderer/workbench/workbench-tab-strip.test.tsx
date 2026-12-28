// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { IdTerminal } from "@nyte-ai/sdk/server";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { NO_DESIGN, NO_EMULATION } from "../../shared/browser-contract.ts";
import { previewUrl } from "../../shared/file-preview.ts";
import { applyBrowserEvent } from "../browser/browser-surfaces.ts";
import { resetTerminalStore, terminalActions } from "../terminal/terminal-store.ts";
import type { TerminalHost } from "../terminal/terminal-host.ts";
import { workbench } from "./store.ts";
import "../shell/workbench-tabs.ts";
import { WorkbenchTabStrip } from "./workbench-tab-strip.tsx";
import { settle } from "../../../test/settle.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const TERMINAL: IdTerminal = "term_00000001-0000-4000-8000-000000000000";

let views = 0;
let root: ReturnType<typeof createRoot> | undefined;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  workbench.dispatch(currentView(), { kind: "close", id: "page" });
  document.body.replaceChildren();
  act(() => resetTerminalStore());
});

function fakeServer() {
  const calls: { readonly method: string; readonly params: unknown }[] = [];
  let title: string | undefined;

  const host: TerminalHost = {
    name: "Mac",
    open: () => ({
      binaryType: "blob",
      send: () => undefined,
      close: () => undefined,
      addEventListener: () => undefined,
    }),
    connection: {
      call: async (method: string, params: { readonly title?: string }) => {
        calls.push({ method, params });

        if (method === "terminals.rename") title = params.title === "" ? undefined : params.title;

        if (method === "terminals.connect") {
          return { ticket: "AAAAAAAAAAAAAAAAAAAAAA", expires: "" };
        }

        return { cursor: "c" };
      },
      // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub: the list a terminals.watch begins with.
      watch: async function* (method: string, params: unknown) {
        calls.push({ method, params });
        yield { cursor: "c", terminals: [{ id: TERMINAL, busy: false, title }] };
      } as unknown as TerminalHost["connection"]["watch"],
      supports: () => true,
    },
  };

  return { host, calls, renamed: () => calls.filter((call) => call.method === "terminals.rename") };
}

async function renderStrip(host: TerminalHost): Promise<HTMLElement> {
  views += 1;
  const view = `/work/strip-${String(views)}`;

  await act(async () => {
    await terminalActions.open({ id: "shell", host, terminal: TERMINAL, folder: view });
  });

  workbench.dispatch(view, {
    kind: "add",
    tab: { id: "shell", kind: "terminal", terminal: TERMINAL, owner: "user" },
    activate: true,
  });
  workbench.dispatch(view, {
    kind: "add",
    tab: { id: "page", kind: "browser", url: "about:blank", surface: null },
    activate: false,
  });
  workbench.dispatch(view, {
    kind: "add",
    tab: {
      id: "diff",
      kind: "changes",
      scope: { kind: "uncommitted" },
      selectedPath: null,
      pathRevealRevision: 0,
      scrollTop: 0,
    },
    activate: false,
  });
  workbench.dispatch(view, { kind: "add", tab: { id: "side", kind: "side" }, activate: false });

  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root?.render(<WorkbenchTabStrip viewKey={view} />));
  await settle();

  return container;
}

function tabNamed(name: string): HTMLElement {
  const tab = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find(
    (candidate) => candidate.getAttribute("aria-label") === name,
  );

  if (tab === undefined) throw new Error(`no tab named ${name}`);

  return tab;
}

async function openMenu(name: string): Promise<HTMLElement> {
  const trigger = tabNamed(name).parentElement;

  if (trigger === null) throw new Error(`the ${name} tab has no box`);
  act(() => {
    trigger.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
    );
  });
  await settle();

  const menu = document.querySelector<HTMLElement>(`[aria-label="${name} actions"]`);

  if (menu === null) throw new Error(`no menu for ${name}`);

  return menu;
}

function menuEntries(menu: HTMLElement): string[] {
  return [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((item) =>
    item.getAttribute("role") === "separator" ? "—" : (item.textContent ?? ""),
  );
}

async function closeMenu(): Promise<void> {
  act(() => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  await settle();
}

const LAYOUT_ENTRIES = [
  "Split Right",
  "Split Down",
  "—",
  "Close Tab",
  "Close Others",
  "Close to the Right",
];

test("each tab's menu offers New only on Terminal and Browser, and Rename only where the server keeps a title", async () => {
  const server = fakeServer();
  await renderStrip(server.host);

  expect(menuEntries(await openMenu("Terminal"))).toEqual([
    "New Terminal",
    "Rename Tab…",
    "Refresh Screen",
    "—",
    ...LAYOUT_ENTRIES,
  ]);
  await closeMenu();
  expect(menuEntries(await openMenu("Browser"))).toEqual(["New Browser", "—", ...LAYOUT_ENTRIES]);
  await closeMenu();
  expect(menuEntries(await openMenu("Changes"))).toEqual(LAYOUT_ENTRIES);
  await closeMenu();
  expect(menuEntries(await openMenu("Side Chat"))).toEqual(LAYOUT_ENTRIES);
});

test("renaming a terminal tab renames the terminal on the server, and the tab shows the server's title", async () => {
  const server = fakeServer();
  await renderStrip(server.host);

  const rename = [...(await openMenu("Terminal")).querySelectorAll('[role="menuitem"]')].find(
    (item) => item.textContent === "Rename Tab…",
  );

  if (!(rename instanceof HTMLElement)) throw new Error("no Rename Tab… item");
  act(() => rename.click());
  await settle();

  const input = document.querySelector<HTMLInputElement>('input[aria-label="Rename Terminal"]');

  if (input === null) throw new Error("no rename field");
  act(() => {
    // oxlint-disable-next-line no-restricted-globals -- The prototype's setter types past React's value tracker, as a person would.
    Reflect.set(HTMLInputElement.prototype, "value", "  dev server ", input);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await settle();

  expect(server.renamed()).toEqual([
    { method: "terminals.rename", params: { id: TERMINAL, title: "dev server" } },
  ]);
  expect(tabNamed("dev server")).toBeDefined();
  expect(document.querySelector('input[aria-label^="Rename"]')).toBeNull();
});

function stripLabels(): string[] {
  return [...document.querySelectorAll<HTMLElement>('[role="tab"]')].map(
    (tab) => tab.getAttribute("aria-label") ?? "",
  );
}

function currentView(): string {
  return `/work/strip-${String(views)}`;
}

async function choose(menu: HTMLElement, entry: string): Promise<void> {
  const item = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (candidate) => candidate.textContent === entry,
  );

  if (item === undefined) throw new Error(`no ${entry} item`);
  act(() => item.click());
  await settle();
}

test("Split Right moves a tab out of the titlebar into a group of its own, and Alt+Shift+→ reorders the rest", async () => {
  await renderStrip(fakeServer().host);

  expect(stripLabels()).toEqual(["Terminal", "Browser", "Changes", "Side Chat"]);
  await choose(await openMenu("Browser"), "Split Right");
  expect(stripLabels()).toEqual(["Terminal", "Changes", "Side Chat"]);
  expect(workbench.getView(currentView()).active).toBe("page");

  act(() => {
    tabNamed("Terminal").dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowRight",
        altKey: true,
        shiftKey: true,
        bubbles: true,
      }),
    );
  });
  await settle();
  expect(stripLabels()).toEqual(["Changes", "Terminal", "Side Chat"]);
});

test("Escape ends a tab's drag where it began, and the release moves nothing", async () => {
  await renderStrip(fakeServer().host);
  const slot = tabNamed("Terminal").closest<HTMLElement>("[data-strip-slot]");
  const point = (type: string, clientX: number): void =>
    act(() => {
      slot?.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          button: 0,
          clientX,
          isPrimary: true,
          pointerId: 1,
        }),
      );
    });
  const lefts = ["Terminal", "Browser", "Changes", "Side Chat"].map((name) =>
    tabNamed(name).closest<HTMLElement>("[data-strip-slot]"),
  );
  let stopped = true;

  for (const [index, each] of lefts.entries()) {
    if (each !== null) each.getBoundingClientRect = () => new DOMRect(index * 100, 0, 90, 24);
  }
  if (slot !== null) {
    slot.setPointerCapture = () => undefined;
    slot.hasPointerCapture = () => false;
  }
  const heard = (event: KeyboardEvent): void => {
    if (event.key === "Escape") stopped = false;
  };

  document.body.addEventListener("keydown", heard);
  point("pointerdown", 10);
  point("pointermove", 250);
  act(() => {
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  point("pointerup", 250);
  expect(stopped).toBe(true);
  expect(stripLabels()).toEqual(["Terminal", "Browser", "Changes", "Side Chat"]);

  point("pointerdown", 10);
  point("pointermove", 250);
  point("pointerup", 250);
  expect(stripLabels()[0]).not.toBe("Terminal");
  document.body.removeEventListener("keydown", heard);
});

const FILE = previewUrl({ folder: "/work", path: "site/index.html" });

test.each([
  ["https://www.a.test/a%20b", "Docs", "Docs"],
  ["https://www.a.test/a%20b", "", "a.test"],
  ["https://www.a.test/a%20b", "a.test/a b", "a.test"],
  [FILE, "Home", "Home"],
  [FILE, FILE, "index.html"],
])("a Browser tab on %s titled %j is called %s", async (url, title, label) => {
  await renderStrip(fakeServer().host);

  act(() =>
    applyBrowserEvent({
      kind: "browser_changed",
      surface: "page",
      state: {
        url,
        title,
        loading: false,
        canGoBack: false,
        canGoForward: false,
        secure: "https",
        blocking: "on",
        blocked: 0,
        error: undefined,
        agentHolders: 0,
        shared: false,
        driver: undefined,
        emulation: NO_EMULATION,
        fullscreen: false,
        deniedPermissions: [],
        design: NO_DESIGN,
      },
    }),
  );
  expect(stripLabels()).toEqual(["Terminal", label, "Changes", "Side Chat"]);
});

test("a folded group shows again from the More Tabs menu", async () => {
  await renderStrip(fakeServer().host);
  const view = currentView();

  await choose(await openMenu("Browser"), "Split Down");
  const layout = workbench.getView(view).layout;

  if (layout === null || layout.root.kind !== "split") throw new Error("no split");
  const folded = layout.root.children[1].node.id;

  act(() =>
    workbench.dispatch(view, {
      kind: "layout",
      action: { kind: "collapse", node: folded, collapsed: true },
    }),
  );
  await settle();

  const more = document.querySelector<HTMLElement>('[aria-label="More tabs"]');

  if (more === null) throw new Error("no More Tabs button");
  act(() => more.click());
  await settle();
  const menu = document.querySelector<HTMLElement>('[role="menu"]');

  if (menu === null) throw new Error("no More Tabs menu");
  await choose(menu, "Show Browser");
  expect(workbench.getView(view).active).toBe("page");
  expect(document.querySelector('[aria-label="More tabs"]')).toBeNull();
});
