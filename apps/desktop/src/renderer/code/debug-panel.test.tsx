// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { DebugSession, DebugStop } from "@nyte-ai/sdk/server";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { debugMemory } from "./breakpoints.ts";
import { DebugPanel } from "./debug-panel.tsx";
import { Debugger, DebuggerContext } from "./debugger.ts";
import { StatusBar } from "./status-bar.tsx";

const SESSION: DebugSession = {
  id: "one",
  status: "running",
  adapter: "dlv",
  kind: "program",
  target: ".",
  folder: "/repo",
};

const STOP: DebugStop = {
  number: 1,
  reason: "breakpoint",
  path: "a.go",
  line: 3,
  function: "main.main",
  thread: 1,
  frames: [{ index: 0, function: "main.main", path: "a.go", line: 3 }],
  locals: [
    { name: "n", value: "1" },
    { name: "s", value: '"xx', cut: 9 },
    { name: "items", value: "[1]", ref: 7 },
  ],
};

let unmount = (): void => undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  debugMemory.set({});
});

afterEach(() => {
  unmount();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function shown(first: Partial<DebugSession>) {
  const calls: { readonly method: string; readonly params: unknown }[] = [];
  const events: DebugSession[] = [{ ...SESSION, ...first }];
  let wake = (): void => undefined;
  const stub = {
    state: { get: () => ({ kind: "open" }), subscribe: () => () => undefined },
    supports: () => true,
    call: (method: string, params: unknown) => {
      calls.push({ method, params });

      return Promise.resolve({
        adapters: [],
        servers: [],
        variables: [
          { name: "n", value: "1" },
          { name: "s", value: '"xxyyyyyyyyy"' },
        ],
        answer: { state: "complete" },
      });
    },
    async *watch(method: string, _params: unknown, { signal }: { readonly signal: AbortSignal }) {
      while (!signal.aborted) {
        const next = method === "debug.watch" ? events.shift() : undefined;

        if (next !== undefined) {
          yield next;
          continue;
        }
        await new Promise<void>((resolve) => {
          if (method === "debug.watch") wake = resolve;
          signal.addEventListener("abort", () => resolve());
        });
      }
    },
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a stub of what the debugger asks of the server
  const connection = stub as unknown as Connection;
  const debug = new Debugger({
    connection,
    folder: "/repo",
    documents: {
      get: () => ({ documents: new Map() }),
      subscribe: () => () => undefined,
      save: () => Promise.resolve(),
      look: () => Promise.resolve([]),
    },
  });
  const close = debug.start(() => undefined);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const none = (): void => undefined;

  await act(async () => {
    root.render(
      <TooltipProvider>
        <DebuggerContext value={debug}>
          <DebugPanel activePath={null} onSelect={none} onClose={none} />
          <StatusBar
            connection={connection}
            folder="/repo"
            repository={null}
            activePath={null}
            filePath={null}
            languageOpen={false}
            onLanguageOpenChange={none}
            languageReturnFocus={() => true}
            problems={{ errors: 0, warnings: 0, during: 0 }}
            onToggleDebug={none}
            onToggleProblems={none}
            onToggleTerminal={none}
            onGoToLine={none}
            onOpenFile={none}
          />
        </DebuggerContext>
      </TooltipProvider>,
    );
    debug.open(SESSION);
  });
  unmount = () => {
    act(() => root.unmount());
    close();
  };
  const find = (selector: string): HTMLElement => {
    const found = host.querySelector<HTMLElement>(selector);

    if (found === null) throw new Error(`Nothing is ${selector}`);

    return found;
  };

  return {
    host,
    find,
    asked: (method: string) => calls.filter((call) => call.method === method),
    send: (event: Partial<DebugSession>) =>
      act(async () => {
        events.push({ ...SESSION, ...event });
        wake();
      }),
    click: (selector: string) => act(async () => find(selector).click()),
    submit: () =>
      act(async () => {
        const { activeElement } = document;

        if (!(activeElement instanceof HTMLInputElement)) throw new Error("No field has the focus");
        activeElement.form?.requestSubmit();
      }),
  };
}

test("the status bar says that a program starts while it is built, and that it runs after", async () => {
  const view = await shown({ status: "starting" });
  const status = (): string => view.find('footer [role="status"]').textContent;

  expect(status()).toBe("starting");
  await view.send({ status: "running" });
  expect(status()).toBe("running");
});

test("a program that ended leaves its output the whole panel, and says where it was ended", async () => {
  const view = await shown({});

  expect(view.host.textContent).toContain("Choose Exceptions…");
  await view.send({ status: "ended", end: { why: "stopped" } });
  const columns = view.find('[aria-label="Debug"] [role="log"]').closest("[aria-busy]");

  expect(columns?.children).toHaveLength(1);
  expect(view.host.textContent).toContain("Ended in another window");
});

test("another window's breakpoints are not called a chat's", async () => {
  const view = await shown({ breakpoints: [{ path: "a.go", line: 3, bound: true }] });

  expect(view.host.textContent).toContain("a.go:3set in another window");
});

test("a value's field has all of it, sends only a change, and gives the focus back", async () => {
  const view = await shown({ status: "stopped", stop: STOP });

  await view.click('[aria-label="Set s"]');
  const field = view.find('[aria-label^="New value of s"]');

  expect(field instanceof HTMLInputElement && field.value).toBe('"xxyyyyyyyyy"');
  field.focus();
  await view.submit();
  expect(view.asked("debug.set")).toEqual([]);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Set s");
});

test("the panel takes the focus of a field that goes away with the program", async () => {
  const view = await shown({ status: "stopped", stop: STOP });

  view.find('[aria-label^="Evaluate an expression"]').focus();
  await view.send({ status: "ended", end: { why: "exited", code: 0 } });
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Debug");
});

test("a click in the field of a variable with more inside doesn't open the variable", async () => {
  const view = await shown({ status: "stopped", stop: STOP });

  await view.click('[aria-label="Set items"]');
  await view.click('[aria-label^="New value of items"]');
  expect(view.asked("debug.variables")).toEqual([]);
  expect(view.host.querySelector('[aria-label="Variables"] [aria-expanded="true"]')).toBeNull();
});
