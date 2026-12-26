import type { Connection } from "@nyte-ai/sdk/connect";
import type { Events } from "@nyte-ai/sdk/server";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";
import { App } from "./app.tsx";
import { ensureHighlighterPreloaded } from "./app-commands.ts";
import { applyAppearance } from "./appearance.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { deviceSettings } from "./settings/device.ts";
import recorded from "./tests-recorded.json" with { type: "json" };

declare global {
  interface Window {
    readonly rendererKey: (payload: string) => void;
    readonly rendererShot?: (payload: string) => void;
    readonly fixtureFailure?: string;
  }
}

const FOLDER = "/nyte-tests-test";
const TEST = "shop/price_test.go";
const SOURCE = "shop/price.go";
const WEB = "web/add.test.ts";
const CHAT = "chat_tests";

type Answer = "file" | "one" | "cover" | "partial" | "unavailable" | "build";

const DISK: Readonly<Record<string, string>> = {
  [TEST]: "fb377995e6cb708b327472cd9eac6484",
  [SOURCE]: "9f6293b04d6fc148cce168f2e9bc61a4",
  [WEB]: "7da63f2ab4da5bedf49dc046f00ef6f3",
};

const TEXTS: Readonly<Record<string, string>> = recorded.texts;

interface Engine {
  answers: Answer;
  readonly calls: { readonly method: string; readonly params: unknown }[];
  readonly drawnWhenListed: boolean[];
  readonly go: (steps?: number) => void;
  readonly stopped: () => number;
}

function gate() {
  let allowed = 0;
  let wake: (() => void) | undefined;

  return {
    go: (steps = Number.POSITIVE_INFINITY): void => {
      allowed += steps;
      wake?.();
    },
    close: (): void => {
      allowed = 0;
    },
    async pass(aborted: Promise<void>, signal: AbortSignal | undefined): Promise<void> {
      while (allowed <= 0 && signal?.aborted !== true) {
        await Promise.race([
          new Promise<void>((resolve) => {
            wake = resolve;
          }),
          aborted,
        ]);
      }
      allowed -= 1;
    },
  };
}

function text(params: unknown, name: string): string {
  if (typeof params !== "object" || params === null || !(name in params)) return "";
  const value: unknown = Object.entries(params).find(([key]) => key === name)?.[1];

  return typeof value === "string" ? value : "";
}

function engineConnection(older: boolean): {
  readonly connection: Connection;
  readonly engine: Engine;
} {
  const steps = gate();
  const calls: { method: string; params: unknown }[] = [];
  const versions = new Map<string, number>();
  const sinks = new Map<string, (event: Events<"documents.open">) => void>();
  let stopped = 0;
  const engine: Engine = {
    answers: "file",
    calls,
    drawnWhenListed: [],
    go: steps.go,
    stopped: () => stopped,
  };
  const open = { kind: "open" as const, server: { version: "0.4.0", api: 1 }, fit: "fits" };
  const stub = {
    state: { get: () => open, subscribe: (): (() => void) => () => {} },
    wake: () => {},
    close: () => {},
    outbox: { subscribe: () => () => undefined, get: () => [] },
    supports: (method: string) => !(older && method.startsWith("tests.")),
    call: (method: string, params: unknown): Promise<unknown> => {
      if (/^(?:tests|chats\.send|documents\.save)/u.test(method)) calls.push({ method, params });
      if (method === "tests.list") engine.drawnWhenListed.push(editorRoot() !== null);
      const path = text(params, "path");
      const version = versions.get(path) ?? 1;

      switch (method) {
        case "tests.list":
          return Promise.resolve(
            path === TEST
              ? recorded.list
              : path === WEB
                ? recorded.listWeb
                : { runner: "go", folder: "shop", tests: [], answer: { state: "complete" } },
          );
        case "documents.change": {
          versions.set(path, version + 1);
          sinks.get(path)?.({
            version: version + 1,
            from: version,
            origin: text(params, "origin"),
            edits: [],
            disk: DISK[path] ?? "",
            dirty: true,
          });

          return Promise.resolve({ version: version + 1 });
        }
        case "documents.save":
          sinks.get(path)?.({
            version,
            from: version,
            edits: [],
            disk: DISK[path] ?? "",
          });

          return Promise.resolve({ cursor: "2", version: "saved" });
        case "documents.read":
          return Promise.resolve({ text: TEXTS[path] ?? "", version, disk: DISK[path] });
        case "commands.list":
          return Promise.resolve({ commands: [] });
        case "chats.list":
          return Promise.resolve({ chats: [] });
        case "language.tokens":
          return Promise.resolve({ types: [], modifiers: [], data: [] });
        case "language.status":
          return Promise.resolve({ servers: [] });
        default:
          return Promise.resolve({});
      }
    },
    async *watch(method: string, params: unknown, options?: { readonly signal?: AbortSignal }) {
      const signal = options?.signal;
      const aborted = new Promise<void>((resolve) => {
        if (signal?.aborted === true) resolve();
        else signal?.addEventListener("abort", () => resolve(), { once: true });
      });

      if (method === "tests.follow") {
        calls.push({ method, params });
        steps.close();
        const answers = recorded[engine.answers];
        const events = answers.slice(0, -1);

        for (const event of events) {
          yield event;
          await steps.pass(aborted, signal);
          if (signal?.aborted === true) {
            stopped += 1;

            return undefined;
          }
        }

        return answers.at(-1);
      }
      if (method === "documents.open") {
        const path = text(params, "path");
        const queued: Events<"documents.open">[] = [];
        let wake: (() => void) | undefined;

        sinks.set(path, (event) => {
          queued.push(event);
          wake?.();
        });
        yield { text: TEXTS[path] ?? "", version: 1, disk: DISK[path] };
        while (signal?.aborted !== true) {
          const next = queued.shift();

          if (next !== undefined) {
            yield next;
            continue;
          }
          await Promise.race([
            new Promise<void>((resolve) => {
              wake = resolve;
            }),
            aborted,
          ]);
        }

        return undefined;
      }
      if (method === "files.watch") {
        yield { cursor: "1", root: FOLDER, files: [SOURCE, TEST, WEB], ignored: [] };
      } else if (method === "git.watch" || method === "review.watch") {
        yield { files: [] };
      } else if (method === "turns.watch") {
        yield {
          read_through: "0",
          chat: { id: CHAT, title: "Fix the total", folder: FOLDER, held: false },
          turns: [],
          runs: [],
          inbox: [],
        };
      } else if (method === "language.diagnostics") {
        yield { diagnostics: [] };
      }

      await aborted;

      return undefined;
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a stub of the workspace, document, language and test calls App makes
  return { connection: stub as unknown as Connection, engine };
}

const KEYS: Readonly<Record<string, { readonly code: string; readonly keyCode: number }>> = {
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  Backspace: { code: "Backspace", keyCode: 8 },
  Enter: { code: "Enter", keyCode: 13 },
  Escape: { code: "Escape", keyCode: 27 },
  t: { code: "KeyT", keyCode: 84 },
  r: { code: "KeyR", keyCode: 82 },
  k: { code: "KeyK", keyCode: 75 },
  ".": { code: "Period", keyCode: 190 },
};

const ALT = 1;
const SHIFT = 8;
const PRIMARY = navigator.userAgent.includes("Mac") ? 4 : 2;

function send(payload: object): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      document.removeEventListener("renderer-key-pressed", done);
      resolve();
    };

    document.addEventListener("renderer-key-pressed", done);
    window.rendererKey(JSON.stringify(payload));
  });
}

const press = (key: string, modifiers = 0): Promise<void> => send({ key, ...KEYS[key], modifiers });

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

async function until<Value>(
  read: () => Value | undefined | null | false,
  what: string,
): Promise<Value> {
  for (let frame = 0; frame < 240; frame += 1) {
    const value = read();

    if (value !== undefined && value !== null && value !== false) return value;
    await nextFrame();
  }

  throw new Error(`Timed out waiting for ${what}: ${window.fixtureFailure ?? "no error"}`);
}

function editorRoot(scope: Document | ShadowRoot = document): ShadowRoot | null {
  for (const element of scope.querySelectorAll("*")) {
    const inner = element.shadowRoot;

    if (inner === null || element.closest("[hidden]") !== null) continue;
    if (inner.querySelector("[data-line]") !== null) return inner;
    const deeper = editorRoot(inner);

    if (deeper !== null) return deeper;
  }

  return null;
}

function labels(selector: string): string[] {
  return [...document.querySelectorAll(selector)]
    .filter((found) => found.closest("[hidden]") === null)
    .map((found) => found.getAttribute("aria-label") ?? "");
}

function texts(selector: string): string[] {
  return [...document.querySelectorAll(selector)]
    .filter((found) => found.closest("[hidden]") === null)
    .map((found) => found.textContent);
}

function controls(): string[] {
  const root = editorRoot();

  return [...(root?.querySelectorAll<HTMLSlotElement>("slot[data-nyte-test]") ?? [])].flatMap(
    (slot) => {
      const line = slot.closest("[data-column-number]")?.getAttribute("data-column-number") ?? "";

      return slot
        .assignedElements()
        .map((held) => `${line} ${held.querySelector("button")?.getAttribute("aria-label") ?? ""}`);
    },
  );
}

function control(name: string): HTMLButtonElement {
  const found = [
    ...document.querySelectorAll<HTMLButtonElement>("[slot^='nyte-test-'] button"),
  ].find(
    (button) => button.closest("[hidden]") === null && button.ariaLabel?.includes(name) === true,
  );

  if (found === undefined) throw new Error(`No control for ${name}`);

  return found;
}

function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll("button")].find(
    (held) =>
      held.closest("[hidden]") === null && (held.textContent === label || held.ariaLabel === label),
  );

  if (found === undefined) throw new Error(`No button ${label}`);

  return found;
}

function notes(): string[] {
  const root = editorRoot();

  return [
    ...document.querySelectorAll<HTMLElement>("[slot^='annotation'] [data-review-ui] [role=group]"),
  ]
    .filter((note) => note.closest("[hidden]") === null)
    .map((note) => {
      const top = note.getBoundingClientRect().top;
      const under = [
        ...(root?.querySelectorAll("[data-line]:not([data-column-number])") ?? []),
      ].findLast((line) => line.getBoundingClientRect().bottom <= top + 1);

      return `${under?.getAttribute("data-line") ?? "?"} ${note.ariaLabel ?? ""}: ${note.querySelector("pre")?.textContent ?? ""}`;
    });
}

function missedLines(): string[] {
  return [...(editorRoot()?.querySelectorAll("[data-line]:not([data-column-number])") ?? [])]
    .filter((line) => getComputedStyle(line).backgroundImage !== "none")
    .map((line) => line.getAttribute("data-line") ?? "");
}

const summary = (): string => texts('[aria-label="Tests"] header [role="status"]').join();

const panelNotes = (): string[] => texts('[aria-label="Tests"] [role="note"]');

const rows = (): string[] => labels('[aria-label="Tests"] [data-slot="row-primary"]');

async function takeShot(name: string): Promise<void> {
  if (window.rendererShot === undefined) return;
  const taken = new Promise<void>((resolve) => {
    document.addEventListener("renderer-shot-taken", () => resolve(), { once: true });
  });

  await nextFrame();
  await nextFrame();
  window.rendererShot(name);
  await taken;
}

async function mount(
  older: boolean,
): Promise<{ readonly engine: Engine; readonly unmount: () => void }> {
  const { connection, engine } = engineConnection(older);
  const host = document.createElement("div");

  host.style.cssText = "width:100vw;height:100vh;";
  document.body.append(host);
  const root = createRoot(host);

  root.render(
    <TooltipProvider>
      <App
        connection={connection}
        folder={FOLDER}
        settings={deviceSettings}
        initialSidebarOpen={false}
        initialTab={{ kind: "file", path: TEST }}
      />
    </TooltipProvider>,
  );
  await until(
    () => editorRoot()?.querySelector('[data-line="24"]')?.textContent.includes("TestLater"),
    "the test file",
  );

  return {
    engine,
    unmount: () => {
      root.unmount();
      host.remove();
    },
  };
}

const openPath = async (path: string, line: string): Promise<void> => {
  await press("k", PRIMARY);
  const input = await until(
    () => document.querySelector<HTMLInputElement>('[role="dialog"] input'),
    "the command menu",
  );

  await until(() => document.activeElement === input, "the command menu to take focus");
  input.select();
  for (const character of path) {
    await send({ key: character, code: "", keyCode: 0, text: character });
  }
  await until(
    () => texts('[role="option"]').some((option) => option.includes(path.split("/")[1] ?? "")),
    path,
  );
  await press("Enter");
  await until(() => editorRoot()?.querySelector(`[data-line="${line}"]`), `the text of ${path}`);
  await until(
    () =>
      document.querySelector(`[role="tab"][aria-selected="true"]`)?.getAttribute("title") === path,
    `the tab of ${path}`,
  );
};

export async function run(): Promise<string> {
  window.nyteShell = {
    ...getShellBridge(),
    platform: navigator.userAgent.includes("Mac") ? "darwin" : "linux",
  };
  if (window.rendererShot !== undefined) await scenario("light");

  return scenario("dark");
}

async function scenario(mode: "light" | "dark"): Promise<string> {
  const shot = (name: string): Promise<void> => takeShot(`${name}-${mode}`);

  deviceSettings.theme.set(mode);
  applyAppearance(deviceSettings);
  ensureHighlighterPreloaded(["go", "typescript"]);
  deviceSettings.chatDocks.set({});

  const old = await mount(true);

  await nextFrame();
  await nextFrame();
  await press("t", ALT + PRIMARY);
  const older = {
    controls: controls(),
    tests: texts("footer button").filter((label) => label.startsWith("Tests")),
    file: labels('[aria-label="Tests in this file"]'),
    asked: old.engine.calls,
  };

  old.unmount();
  deviceSettings.chatDocks.set({
    [FOLDER]: { shown: false, width: 448, docked: CHAT, at: 1 },
  });

  const { engine, unmount } = await mount(false);
  const asked = (method: string): unknown[] =>
    engine.calls.filter((call) => call.method === method).map((call) => call.params);

  try {
    await until(() => controls().length === 3, "the controls of the tests");
    await shot("listed");
    control("Run TestTotal").dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, composed: true }),
    );
    await until(() => texts('[role="menuitem"]').length > 0, "the menu of a test");
    const listed = {
      controls: controls(),
      asked: asked("tests.list"),
      drawn: engine.drawnWhenListed.slice(),
      menu: texts('[role="menuitem"]'),
    };

    await press("Escape");
    await until(() => texts('[role="menuitem"]').length === 0, "the menu to close");
    engine.answers = "one";
    control("Run TestTotal").click();
    await until(() => asked("tests.follow").length === 1, "the run of one test");
    await until(() => controls()[0]?.includes("running"), "the test to run");
    const running = { controls: controls(), status: texts('footer [role="status"]') };

    engine.go();
    await until(() => notes().length === 1, "the failure at its line");
    await until(() => rows().length > 0, "the panel");
    const failed = {
      asked: asked("tests.follow")[0],
      controls: controls(),
      notes: notes(),
      summary: summary(),
      rows: rows(),
      panel: panelNotes(),
    };

    engine.answers = "file";
    await press("t", ALT + SHIFT + PRIMARY);
    await until(() => asked("tests.follow").length === 2, "the run of the file");
    engine.go(2);
    await until(() => controls().some((held) => held.includes("failed")), "the first test to end");
    const during = { controls: controls(), notes: notes(), summary: summary() };

    await shot("running");
    engine.go();
    await until(() => summary().includes("1 skipped"), "the run of the file to end");
    await until(() => notes().length === 1, "the failure at its line again");
    const file = {
      asked: asked("tests.follow")[1],
      controls: controls(),
      notes: notes(),
      summary: summary(),
    };

    await shot("failed");
    button("Send to Agent").click();
    await until(
      () => texts('[aria-label="Tests"] [role="group"] [role="status"]')[0],
      "the failure to be sent",
    );
    const sent = {
      message: asked("chats.send"),
      said: texts('[aria-label="Tests"] [role="group"] [role="status"]'),
    };

    button("Close Chat").click();
    const editable = await until(
      () => editorRoot()?.querySelector<HTMLElement>("[contenteditable='true']"),
      "the text",
    );

    editable.focus();
    await send({ key: "/", code: "", keyCode: 0, text: "/" });
    await send({ key: "Enter", ...KEYS["Enter"], text: "\r" });
    await until(
      () => controls().some((held) => held.includes("out of date")),
      "results out of date",
    );
    await until(() => notes().some((held) => held.startsWith("11 ")), "the failure to move");
    const edited = { controls: controls(), notes: notes(), rows: rows() };

    await shot("out-of-date");
    await press("Backspace");
    await press("Backspace");
    await until(() => controls()[0]?.startsWith("8 "), "the text as it was");
    await press("r", ALT + PRIMARY);
    await until(() => asked("tests.follow").length === 3, "the last run again");
    engine.go(2);
    await until(() => controls().some((held) => held.includes("failed")), "the first test to end");
    await press(".", ALT + PRIMARY);
    await until(() => summary().includes("Stopped"), "the run to stop");
    await until(() => engine.stopped() === 1, "the server's call to be canceled");
    const stopped = {
      saved: asked("documents.save"),
      controls: controls(),
      summary: summary(),
      notes: panelNotes(),
    };

    await shot("stopped");
    engine.answers = "cover";
    button("Run with Coverage").click();
    await until(() => asked("tests.follow").length === 4, "the run with coverage");
    engine.go();
    await until(() => rows().some((held) => held.startsWith(SOURCE)), "the coverage");
    const measured = rows();
    const listedSource = (): number =>
      asked("tests.list").filter((params) => text(params, "path") === SOURCE).length;

    [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Coverage"] button')][0]?.click();
    await until(() => missedLines().length > 0, "the lines no test ran");
    await until(() => listedSource() > 0, "the tests of the file to be asked for");
    const covered = {
      asked: asked("tests.follow")[3],
      rows: measured,
      missed: missedLines(),
      list: listedSource(),
    };

    await shot("coverage");
    button("Clear Coverage").click();
    await until(() => missedLines().length === 0, "the coverage to clear");
    const cleared = { rows: rows().filter((held) => held.startsWith(SOURCE)) };

    button("price_test.go").click();
    document.querySelector<HTMLElement>(`[role="tab"][title="${TEST}"]`)?.click();
    await until(() => controls().length === 3, "the test file again");
    engine.answers = "partial";
    control("TestTotalIsNeverNegative").click();
    await until(() => asked("tests.follow").length === 5, "the run that is partial");
    engine.go();
    await until(() => panelNotes().length > 0, "what was not run");
    const partial = { controls: controls(), summary: summary(), notes: panelNotes() };

    await shot("partial");
    engine.answers = "build";
    button("Run Tests").click();
    await until(() => asked("tests.follow").length === 6, "the run that does not build");
    engine.go();
    await until(() => summary().includes("Build"), "the build failure");
    await until(
      () => notes().some((held) => held.includes("Build")),
      "the build failure at its line",
    );
    const build = { controls: controls(), notes: notes(), summary: summary(), rows: rows() };

    await shot("build");
    await openPath(WEB, "3");
    await until(() => controls().length === 1, "the control of the script's test");
    engine.answers = "unavailable";
    button("Run with Coverage").click();
    await until(() => asked("tests.follow").length === 7, "the run that is unavailable");
    engine.go();
    await until(() => summary().includes("Unavailable"), "the answer");
    const unavailable = { controls: controls(), summary: summary(), notes: panelNotes() };

    await shot("unavailable");

    return JSON.stringify({
      older,
      listed,
      running,
      failed,
      during,
      file,
      sent,
      edited,
      stopped,
      covered,
      cleared,
      partial,
      build,
      unavailable,
    } satisfies Record<string, unknown>);
  } finally {
    unmount();
    deviceSettings.chatDocks.set({});
  }
}
