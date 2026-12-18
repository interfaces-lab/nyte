import type { Connection } from "@nyte-ai/sdk/connect";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import "../theme/global.css";
import "../theme/tokens.stylex.ts";
import type { CodeBridge } from "../../shared/code-contract.ts";
import { App } from "./app.tsx";
import type { HostBridge } from "./app.tsx";
import { deviceSettings } from "./settings/device.ts";

declare global {
  interface Window {
    readonly fixtureFailure?: string;
  }
}

const FOLDER = "/tmp/nyte-terminal-reload-test";

interface Call {
  readonly method: string;
  readonly id: unknown;
}

function readId(params: unknown): unknown {
  return typeof params === "object" && params !== null && "id" in params ? params.id : undefined;
}

function stubConnection(calls: Call[]): Connection {
  const open = { kind: "open" as const, server: { version: "0.4.0", api: 1 }, sameSchema: true };
  const stub = {
    state: { get: () => open, subscribe: (): (() => void) => () => {} },
    wake: () => {},
    close: () => {},
    call: (method: string, params: unknown): Promise<unknown> => {
      if (method.startsWith("terminals.")) calls.push({ method, id: readId(params) });

      switch (method) {
        case "terminals.connect":
          return new Promise(() => undefined);
        case "language.symbols":
          return Promise.resolve({ symbols: [] });
        case "language.status":
          return Promise.resolve({ servers: [] });
        default:
          return Promise.resolve({});
      }
    },
    async *watch(method: string, _params: unknown, options?: { readonly signal?: AbortSignal }) {
      if (method === "files.watch") {
        yield { cursor: "1", root: FOLDER, files: [], ignored: [] };
      } else if (method === "git.watch") {
        yield { files: [] };
      } else if (method === "review.watch") {
        yield { files: [] };
      }

      await new Promise<void>((resolve) => {
        if (options?.signal?.aborted === true) resolve();
        else options?.signal?.addEventListener("abort", () => resolve(), { once: true });
      });
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a stub of the workspace and terminal calls App makes
  return stub as unknown as Connection;
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

async function until<Value>(
  read: () => Value | undefined | null | false,
  what: string,
): Promise<Value> {
  for (let frame = 0; frame < 600; frame += 1) {
    const value = read();

    if (value !== undefined && value !== null && value !== false) return value;
    await nextFrame();
  }

  throw new Error(`Timed out waiting for ${what}: ${window.fixtureFailure ?? "no error"}`);
}

function page(calls: Call[]): {
  readonly root: Root;
  readonly ready: () => boolean;
  readonly command: (name: string) => void;
} {
  const element = document.createElement("div");
  let listener: ((command: string) => void) | undefined;
  const host: HostBridge = {
    openFolder: () => Promise.resolve(),
    onCommand: (next) => {
      listener = next;

      return () => {
        listener = undefined;
      };
    },
  };

  for (const before of document.querySelectorAll<HTMLElement>("[data-page]")) {
    before.style.display = "none";
  }
  element.dataset["page"] = "";
  element.style.cssText = "width:100vw;height:100vh;display:flex;";
  document.body.append(element);
  const root = createRoot(element);

  root.render(
    <TooltipProvider>
      <App
        connection={stubConnection(calls)}
        folder={FOLDER}
        settings={deviceSettings}
        host={host}
      />
    </TooltipProvider>,
  );

  return { root, ready: () => listener !== undefined, command: (name) => listener?.(name) };
}

function unload(closing: boolean): void {
  const bridge: Pick<CodeBridge, "closing"> = { closing: () => closing };

  Object.assign(window, { nyteCode: bridge });
  window.dispatchEvent(new Event("beforeunload"));
}

const named = (calls: readonly Call[], method: string): unknown[] =>
  calls.filter((call) => call.method === method).map((call) => call.id);

export async function run(): Promise<string> {
  sessionStorage.clear();
  const calls: Call[] = [];
  const first = page(calls);

  await until(first.ready, "the page");
  first.command("new-terminal");
  await until(() => named(calls, "terminals.start").length === 1, "the first terminal");
  first.command("new-terminal");
  const started = await until(() => {
    const ids = named(calls, "terminals.start");

    return ids.length === 2 ? ids : undefined;
  }, "two terminals to start");

  unload(false);
  const stoppedOnReload = named(calls, "terminals.stop");

  calls.length = 0;
  const second = page(calls);
  const restarted = await until(() => {
    const ids = named(calls, "terminals.start");

    return ids.length === 2 ? ids : undefined;
  }, "the reloaded page to take up its terminals");
  const tabs = [
    ...(document.querySelector("[data-page]:last-of-type")?.querySelectorAll('[role="tab"]') ?? []),
  ].map((tab) => tab.textContent);

  unload(true);
  const stoppedOnClose = named(calls, "terminals.stop");

  second.root.unmount();
  first.root.unmount();

  return JSON.stringify({
    started,
    restarted,
    sameShells: started.length === 2 && started.every((id, index) => restarted[index] === id),
    stoppedOnReload,
    stoppedOnClose,
    stoppedEvery:
      new Set(stoppedOnClose).size === started.length &&
      started.every((id) => stoppedOnClose.includes(id)),
    tabs,
  });
}
