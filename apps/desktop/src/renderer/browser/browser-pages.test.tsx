// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { NO_DESIGN, NO_EMULATION } from "../../shared/browser-contract.ts";
import type { BrowserSurfaceState } from "../../shared/browser-contract.ts";
import { workbench } from "../workbench/store.ts";
import { BrowserPanel } from "./browser-panel.tsx";
import { BrowserWindow } from "./browser-window.tsx";
import { fakeBrowser } from "./fake-browser.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

// oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the browser window reads a connection only to find an agent's chat, which this test's events never name
const NO_CONNECTION = {} as Connection;

const FOLDER = "/repo";

const PAGE = "https://form.test/";

const STATE: BrowserSurfaceState = {
  url: PAGE,
  title: "Form",
  loading: false,
  canGoBack: false,
  canGoForward: false,
  secure: "https",
  blocking: "off",
  blocked: 0,
  error: undefined,
  agentHolders: 0,
  shared: true,
  driver: undefined,
  emulation: NO_EMULATION,
  fullscreen: false,
  deniedPermissions: [],
  design: NO_DESIGN,
};

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  for (const { id } of workbench.getView(FOLDER).tabs) {
    workbench.dispatch(FOLDER, { kind: "close", id });
  }
  delete window.nyteBrowser;
});

function openPages(state: Partial<BrowserSurfaceState> = {}) {
  const closed: string[] = [];
  const shown: string[] = [];
  const designed: string[] = [];
  const { bridge, hear } = fakeBrowser();

  window.nyteBrowser = {
    ...bridge,
    open: () => Promise.resolve({ ...STATE, ...state }),
    setShown: ({ surface, visible }) => shown.push(`${surface} ${String(visible)}`),
    design: ({ change }) => {
      designed.push(change.kind);

      return Promise.resolve();
    },
    history: () => Promise.resolve([]),
    close: ({ surface }) => {
      closed.push(surface);

      return Promise.resolve();
    },
  };

  const show = (tabs: readonly string[]) =>
    act(async () => {
      root.render(
        <TooltipProvider>
          <BrowserWindow connection={NO_CONNECTION} chats={[]} />
          {tabs.map((tab) => (
            <BrowserPanel
              key={tab}
              surface={tab}
              visible
              url={PAGE}
              onUrlChange={() => undefined}
              onCloseAll={() => undefined}
              owner={FOLDER}
            />
          ))}
        </TooltipProvider>,
      );
      await Promise.resolve();
    });

  const addTab = (id: string): void =>
    workbench.dispatch(FOLDER, {
      kind: "add",
      tab: { id, kind: "browser", url: PAGE, surface: null },
      activate: true,
    });

  return { closed, show, addTab, shown, designed, hear };
}

test("a page outlives its closed panel, and ends when its tab closes", async () => {
  const { closed, show, addTab } = openPages();

  addTab("form");
  await show(["form"]);
  await show([]);
  expect(closed).toEqual([]);

  await show(["form"]);
  act(() => workbench.dispatch(FOLDER, { kind: "close", id: "form" }));
  await show([]);
  expect(closed).toEqual(["form"]);

  addTab("later");
  await show(["later"]);
  await show([]);
  act(() => workbench.dispatch(FOLDER, { kind: "close", id: "later" }));
  expect(closed).toEqual(["form", "later"]);
});

test("closed panels keep ten pages, and leave an agent's page to the agent", async () => {
  const pages = Array.from({ length: 11 }, (_, index) => `page-${String(index)}`);
  const { closed, show, addTab } = openPages();

  for (const page of pages) addTab(page);
  await show(pages);
  await show([]);
  expect(closed).toEqual(["page-0"]);

  const agent = openPages({ agentHolders: 1 });

  agent.addTab("agent:chat:p1");
  await agent.show(["agent:chat:p1"]);
  await agent.show([]);
  expect(agent.closed).toEqual(["agent:chat:p1"]);
});

test("a page another window shows says so, and comes here when asked", async () => {
  const { show, shown, hear } = openPages();
  const guest = { surface: "tab", partition: "persist:nyte-agent", generation: 0, painting: false };
  const room = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockReturnValue(new DOMRect(0, 0, 800, 600));
  const said = () => host.textContent.includes("Shown in another window");

  await show(["tab"]);
  act(() => hear({ kind: "browser_guests", guests: [guest] }));
  expect(said()).toBe(false);

  act(() => hear({ kind: "browser_guests", guests: [] }));
  expect(said()).toBe(true);

  shown.length = 0;
  const button = [...host.querySelectorAll("button")].find(
    (each) => each.textContent === "Show Here",
  );

  act(() => button?.click());
  expect(shown).toEqual(["tab true"]);
  act(() => hear({ kind: "browser_guests", guests: [{ ...guest, generation: 1 }] }));
  expect(said()).toBe(false);
  room.mockRestore();
});

test("Escape in the composer leaves Design Mode before it reaches the run", async () => {
  const { show, designed } = openPages({ design: { ...NO_DESIGN, on: true } });
  const composer = document.body.appendChild(document.createElement("form"));
  const heard: string[] = [];

  composer.dataset["composerFrame"] = "chat";
  const input = composer.appendChild(document.createElement("textarea"));
  const field = document.body.appendChild(document.createElement("textarea"));
  const escape = (target: HTMLElement): void => {
    target.focus();
    act(() => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
  };

  input.addEventListener("keydown", () => heard.push("composer"));
  field.addEventListener("keydown", () => heard.push("field"));
  await show(["tab"]);

  escape(input);
  expect({ designed, heard }).toEqual({ designed: ["off"], heard: [] });

  input.setAttribute("aria-expanded", "true");
  escape(input);
  escape(field);
  expect({ designed, heard }).toEqual({ designed: ["off"], heard: ["composer", "field"] });
  composer.remove();
  field.remove();
});
