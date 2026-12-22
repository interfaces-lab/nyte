import type { Connection } from "@nyte-ai/sdk/connect";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";
import { NO_DESIGN, NO_EMULATION } from "../../shared/browser-contract.ts";
import type {
  BrowserBridge,
  BrowserDesignPick,
  BrowserEmulation,
  BrowserEvent,
  BrowserSurfaceState,
} from "../../shared/browser-contract.ts";
import { receiveChatExcerpts } from "../shared/add-to-chat.ts";
import { BrowserPanel } from "./browser-panel.tsx";
import { BrowserWindow } from "./browser-window.tsx";

declare global {
  interface Window {
    readonly rendererKey: (payload: string) => void;
  }
}

const PAGE = "https://a.test/";

const SURFACE = "tab";

const PHONE = { width: 390, height: 844, mobile: true };

const pick = (selector: string): BrowserDesignPick => ({
  source: { kind: "browser", url: PAGE, selector },
  text: selector,
  image: undefined,
  box: { x: 39, y: 100, width: 100, height: 40 },
});

function fakeBrowser() {
  const listeners = new Set<(event: BrowserEvent) => void>();
  const asked = { emulate: new Array<BrowserEmulation>(), share: new Array<boolean>() };
  let state: BrowserSurfaceState = {
    url: PAGE,
    title: "A",
    loading: false,
    canGoBack: false,
    canGoForward: false,
    secure: "https",
    blocking: "off",
    blocked: 0,
    error: undefined,
    agentHolders: 0,
    shared: false,
    emulation: NO_EMULATION,
    fullscreen: false,
    deniedPermissions: [],
    design: NO_DESIGN,
  };
  const hear = (event: BrowserEvent): void => {
    for (const listener of listeners) listener(event);
  };
  const change = (next: Partial<BrowserSurfaceState>): Promise<void> => {
    state = { ...state, ...next };
    hear({ kind: "browser_changed", surface: SURFACE, state });

    return Promise.resolve();
  };
  const unused = (): Promise<never> => Promise.reject(new Error("not in this test"));
  const bridge: BrowserBridge = {
    open: () => Promise.resolve(state),
    navigate: () => Promise.resolve(),
    menu: unused,
    perform: unused,
    close: () => Promise.resolve(),
    design: ({ change: { kind, ...rest } }) => {
      if (kind !== "view") return change({ design: { ...state.design, on: kind === "on" } });
      if (!("view" in rest)) return Promise.resolve();

      return change({
        design: { ...state.design, views: { ...state.design.views, [rest.view]: rest.shown } },
      });
    },
    share: ({ shared }) => {
      asked.share.push(shared);

      return change({ shared });
    },
    emulate: ({ emulation }) => {
      asked.emulate.push(emulation);

      return change({ emulation });
    },
    excerpt: unused,
    find: unused,
    cancelDownload: unused,
    login: unused,
    history: () => Promise.resolve([]),
    forgetHistory: unused,
    shield: unused,
    focusWindow: () => undefined,
    guests: () =>
      Promise.resolve([
        { surface: SURFACE, partition: "persist:test", generation: 0, painting: false },
      ]),
    attach: () => Promise.resolve(),
    setShown: () => undefined,
    onEvent: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };

  return { bridge, hear, asked };
}

function type(text: string): Promise<void> {
  return text.split("").reduce(
    (before, key) =>
      before.then(
        () =>
          new Promise<void>((resolve) => {
            document.addEventListener("renderer-key-pressed", () => resolve(), { once: true });
            window.rendererKey(JSON.stringify({ key, code: "", keyCode: 0, text: key }));
          }),
      ),
    Promise.resolve(),
  );
}

async function until<Value>(read: () => Value | undefined | null | false, what: string) {
  for (let frame = 0; frame < 240; frame += 1) {
    const value = read();

    if (value !== undefined && value !== null && value !== false) return value;
    await new Promise((resolve) => {
      requestAnimationFrame(resolve);
    });
  }

  throw new Error(`Timed out waiting for ${what}: ${document.body.innerText.slice(0, 400)}`);
}

const control = (name: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>('button, [role="menuitemradio"]')].find((element) =>
    (element.getAttribute("aria-label") ?? element.textContent).startsWith(name),
  );

const press = async (name: string): Promise<void> =>
  (await until(() => control(name), name)).click();

const commentBox = () =>
  document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment"]');

const box = (element: Element) => {
  const { x, y, width, height } = element.getBoundingClientRect();

  return { x, y, width, height };
};

export async function run(): Promise<string> {
  applyDisplayMode("light");
  const { bridge, hear, asked } = fakeBrowser();
  const added: unknown[] = [];
  const stopReceiving = receiveChatExcerpts((excerpt) => {
    if ("reference" in excerpt) added.push(excerpt.reference);

    return document.body;
  });
  const host = document.createElement("div");

  window.nyteBrowser = bridge;
  host.style.cssText = "position:fixed;inset:0;display:flex";
  document.body.append(host);
  const root = createRoot(host);

  try {
    root.render(
      <TooltipProvider>
        <BrowserWindow
          // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- it is read only to find an agent's chat, which no event here names
          connection={{} as Connection}
          chats={[]}
        />
        <BrowserPanel
          surface={SURFACE}
          visible
          url={PAGE}
          onUrlChange={() => undefined}
          onCloseAll={() => undefined}
          owner="/repo"
        />
      </TooltipProvider>,
    );
    await press("Share with Agents");
    const shared = await until(
      () => control("Share with Agents")?.getAttribute("aria-pressed") === "true",
      "the tab to read as shared",
    );

    await press("Design Mode");
    await press("Screen and Appearance");
    await press("Phone");
    const guest = await until(() => {
      const found = document.querySelector("webview");

      return found !== null && found.clientWidth === PHONE.width && found;
    }, "the page at a phone's size");
    const page = box(guest);
    const scale = page.width / PHONE.width;

    hear({ kind: "browser_design_pick", surface: SURFACE, pick: pick("#plain") });
    await until(() => added.length === 1, "the pick in the chat");

    await press("Comment");
    hear({ kind: "browser_design_pick", surface: SURFACE, pick: pick("#go") });
    const input = await until(commentBox, "the comment box");

    await until(() => document.activeElement === input, "the comment box to take focus");
    await type("Make it blue");
    hear({ kind: "browser_design_pick", surface: SURFACE, pick: pick("#stray") });
    guest.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
    guest.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await new Promise((resolve) => {
      setTimeout(resolve, 200);
    });
    const kept = commentBox()?.value;
    const popup = box(input.closest('[role="dialog"]') ?? input);
    const pickBottom = page.y + 140 * scale;

    await press("Add to Chat");
    await until(() => added.length === 2, "the comment in the chat");
    await until(() => commentBox() === null, "the comment box to go");

    await press("Exit Design Mode");
    const bar = await until(() => control("Reset Screen and Appearance"), "the size to stay");
    const said = bar.parentElement?.textContent;

    bar.click();
    await until(() => guest.clientWidth !== PHONE.width, "the page to fill the tab again");

    return JSON.stringify({
      shared,
      asked,
      ratio: Math.abs(page.height / page.width - PHONE.height / PHONE.width) < 0.01,
      inWindow: page.y >= 0 && page.y + page.height <= innerHeight,
      kept,
      underPick: popup.y >= pickBottom && popup.y < pickBottom + 20,
      added,
      said,
    });
  } finally {
    stopReceiving();
    root.unmount();
    host.remove();
    delete window.nyteBrowser;
  }
}
