import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { DebugSession, Events } from "@nyte-ai/sdk/server";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";
import { App } from "./app.tsx";
import { ensureHighlighterPreloaded } from "./app-commands.ts";
import { applyAppearance } from "./appearance.ts";
import { listenerSet } from "../lib/listener-set.ts";
import { debugMemory } from "./breakpoints.ts";
import recorded from "./debug-recorded.json" with { type: "json" };
import { getShellBridge } from "../lib/shell-bridge.ts";
import { deviceSettings } from "./settings/device.ts";

declare global {
  interface Window {
    readonly rendererKey: (payload: string) => void;
    readonly rendererShot?: (payload: string) => void;
    readonly fixtureFailure?: string;
  }
}

const FOLDER = "/nyte-debug-test";
const TEST = "shop/price_test.go";
const SOURCE = "shop/price.go";
const PRICE = "web/price.ts";
const CART = "web/cart.ts";
const DOCKED = "chat_docked";
const TITLE = "Fix the total";

const TEXTS: Readonly<Record<string, string>> = recorded.texts;

type Recording = "total" | "crash" | "together" | "never" | "broken" | "moved" | "chats";

function feed<Value>() {
  const queued: { readonly value?: Value; readonly error?: Error }[] = [];
  let wake: (() => void) | undefined;
  const put = (item: (typeof queued)[number]): void => {
    queued.push(item);
    wake?.();
  };

  return {
    push: (value: Value): void => put({ value }),
    fail: (error: Error): void => put({ error }),
    async *read(signal: AbortSignal | undefined): AsyncGenerator<Value> {
      const aborted = new Promise<void>((resolve) => {
        signal?.addEventListener("abort", () => resolve(), { once: true });
      });

      while (signal?.aborted !== true) {
        const next = queued.shift();

        if (next === undefined) {
          await Promise.race([
            new Promise<void>((resolve) => {
              wake = resolve;
            }),
            aborted,
          ]);
          continue;
        }
        if (next.error !== undefined) throw next.error;
        if (next.value !== undefined) yield next.value;
      }
    },
  };
}

function field(params: unknown, name: string): unknown {
  if (typeof params !== "object" || params === null) return undefined;

  return Object.entries(params).find(([key]) => key === name)?.[1];
}

function text(params: unknown, name: string): string {
  const value = field(params, name);

  return typeof value === "string" ? value : "";
}

function fakeEngine(older: boolean) {
  const calls: { readonly method: string; readonly params: unknown }[] = [];
  const versions = new Map<string, number>();
  const documents = new Map<string, ReturnType<typeof feed<Events<"documents.open">>>>();
  const programs = new Map<string, ReturnType<typeof feed<Events<"debug.watch">>>>();
  const sessions = feed<Events<"debug.sessions">>();
  const open: ConnectionState = {
    kind: "open",
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the window reads no more of the server than its version
    server: { version: "0.4.0" } as Extract<ConnectionState, { kind: "open" }>["server"],
    fit: "fits",
  };
  const listeners = listenerSet();
  let now: ConnectionState = open;
  const turn = (next: ConnectionState): void => {
    now = next;
    listeners.notify();
  };
  const answers: {
    adapters: unknown;
    install: () => unknown;
    launch: Recording;
    refuse: ServerError | undefined;
  } = {
    adapters: recorded.missing,
    install: () => recorded.offline,
    launch: "total",
    refuse: undefined,
  };
  const program = (id: string) => {
    const held = programs.get(id) ?? feed<Events<"debug.watch">>();

    programs.set(id, held);

    return held;
  };
  const recordedEvents = (name: Recording): readonly DebugSession[] => {
    const events: unknown = recorded[name];

    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the events are the server's own, recorded
    return events as DebugSession[];
  };
  const recordedId = (name: Recording): string => recordedEvents(name)[0]?.id ?? "";

  const asked = (method: string): number => calls.filter((call) => call.method === method).length;

  const respond = (method: string, params: unknown): unknown => {
    const path = text(params, "path");
    const version = versions.get(path) ?? 1;

    switch (method) {
      case "debug.adapters":
        return answers.adapters;
      case "debug.install":
        return answers.install();
      case "debug.launch":
        return {
          session: { ...recordedEvents(answers.launch)[0], status: "starting" },
          answer: { state: "complete" },
        };
      case "debug.variables":
        if (field(params, "ref") === 1004) return recorded.item;
        if (field(params, "ref") !== undefined) return recorded.items;

        return field(params, "frame") === 1
          ? recorded.caller
          : {
              variables: recordedEvents("total")[asked("debug.set") === 0 ? 3 : 4]?.stop?.locals,
              answer: { state: "complete" },
            };
      case "debug.evaluate": {
        const expressions = field(params, "expressions");
        const asked: readonly unknown[] = Array.isArray(expressions) ? expressions : [];

        return {
          ...recorded.values,
          values: recorded.values.values.filter((value) => asked.includes(value.expression)),
        };
      }
      case "debug.stack":
        return recorded.stack;
      case "debug.threads":
        return text(params, "session") === recordedId("together")
          ? recorded.goroutines
          : recorded.threads;
      case "debug.exceptions":
        return recorded.exceptions;
      case "debug.set":
        return recorded.set;
      case "debug.continue":
      case "debug.next":
      case "debug.step_out":
      case "debug.pause":
        if (answers.refuse !== undefined) throw answers.refuse;

        return { answer: { state: "partial" } };
      case "debug.breakpoint":
      case "debug.stop":
        return { answer: { state: "complete" } };
      case "tests.list":
        return path === TEST
          ? recorded.list
          : { tests: [], answer: { state: "complete" }, folder: "." };
      case "chats.read":
        return { chat: { id: text(params, "chat"), title: TITLE }, turns: [], runs: [], inbox: [] };
      case "chats.list":
        return { chats: [] };
      case "commands.list":
        return { commands: [] };
      case "documents.change":
        versions.set(path, version + 1);
        documents.get(path)?.push({
          version: version + 1,
          from: version,
          origin: text(params, "origin"),
          edits: [],
          disk: `${path}@1`,
          dirty: true,
        });

        return { version: version + 1 };
      case "documents.save":
        documents.get(path)?.push({ version, from: version, edits: [], disk: `${path}@2` });

        return { cursor: "2", version: "saved" };
      case "documents.read":
        return { text: TEXTS[path] ?? "", version, disk: `${path}@1` };
      case "language.tokens":
        return { types: [], modifiers: [], data: [] };
      case "language.status":
        return { servers: [] };
      default:
        return {};
    }
  };

  const stub = {
    state: { get: () => now, subscribe: listeners.subscribe },
    retry: { get: () => undefined, subscribe: () => () => undefined },
    wake: () => {},
    close: () => {},
    outbox: { subscribe: () => () => undefined, get: () => [] },
    supports: (method: string) => !(older && method.startsWith("debug.")),
    call: async (method: string, params: unknown): Promise<unknown> => {
      if (/^(?:debug|chats\.send|documents\.save)/u.test(method)) calls.push({ method, params });

      return respond(method, params);
    },
    async *watch(method: string, params: unknown, options?: { readonly signal?: AbortSignal }) {
      const signal = options?.signal;

      switch (method) {
        case "debug.sessions":
          calls.push({ method, params });
          yield { sessions: [], answer: { state: "complete" } };
          yield* sessions.read(signal);
          break;
        case "debug.watch":
          calls.push({ method, params });
          for await (const event of program(text(params, "session")).read(signal)) {
            yield event;
            if (event.status === "ended") return undefined;
          }
          break;
        case "documents.open": {
          const path = text(params, "path");
          const events = feed<Events<"documents.open">>();

          documents.set(path, events);
          yield { text: TEXTS[path] ?? "", version: 1, disk: `${path}@1` };
          yield* events.read(signal);
          break;
        }
        case "files.watch":
          yield { cursor: "1", root: FOLDER, files: Object.keys(TEXTS), ignored: [] };
          break;
        case "git.watch":
        case "review.watch":
          yield { files: [] };
          break;
        case "turns.watch":
          yield {
            read_through: "0",
            chat: { id: DOCKED, title: "Shop", folder: FOLDER, held: false },
            turns: [],
            runs: [],
            inbox: [],
          };
          break;
        case "language.diagnostics":
          yield { diagnostics: [] };
          break;
        default:
          break;
      }
      await new Promise<void>((resolve) => {
        if (signal?.aborted === true) resolve();
        signal?.addEventListener("abort", () => resolve(), { once: true });
      });

      return undefined;
    },
  };

  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a stub of the workspace, document, test and debugger calls App makes
    connection: stub as unknown as Connection,
    answers,
    asked: (method: string): readonly unknown[] =>
      calls.filter((call) => call.method === method).map((call) => call.params),
    methods: (): readonly string[] => calls.map((call) => call.method),
    play: (name: Recording, from: number, to?: number): void => {
      for (const event of recordedEvents(name).slice(from, to)) program(event.id).push(event);
    },
    say: (event: DebugSession): void => program(event.id).push(event),
    forget: (name: Recording): void =>
      program(recordedId(name)).fail(new ServerError("not_found", "no debug session")),
    list: (listed: readonly DebugSession[]): void =>
      sessions.push({ sessions: [...listed], answer: { state: "complete" } }),
    events: recordedEvents,
    goAway: (): void =>
      turn({ kind: "away", reason: "the connection closed", since: 0, unstable: false }),
    comeBack: (): void => turn(open),
  };
}

const KEYS: Readonly<Record<string, { readonly code: string; readonly keyCode: number }>> = {
  Escape: { code: "Escape", keyCode: 27 },
  Enter: { code: "Enter", keyCode: 13 },
  F5: { code: "F5", keyCode: 116 },
  F9: { code: "F9", keyCode: 120 },
  F10: { code: "F10", keyCode: 121 },
  ";": { code: "Semicolon", keyCode: 186 },
  k: { code: "KeyK", keyCode: 75 },
  w: { code: "KeyW", keyCode: 87 },
};

const SHIFT = 8;
const PRIMARY = navigator.userAgent.includes("Mac") ? 4 : 2;

function send(payload: object): Promise<void> {
  return new Promise((resolve) => {
    document.addEventListener("renderer-key-pressed", () => resolve(), { once: true });
    window.rendererKey(JSON.stringify(payload));
  });
}

const press = (key: string, modifiers = 0): Promise<void> => send({ key, ...KEYS[key], modifiers });

async function type(words: string): Promise<void> {
  for (const character of words) {
    await send({ key: character, code: "", keyCode: 0, text: character });
  }
}

const enter = (): Promise<void> => send({ key: "Enter", ...KEYS["Enter"], text: "\r" });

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

const PANEL = '[aria-label="Debug"]';

function all<Kind extends Element = HTMLElement>(selector: string): Kind[] {
  return [...document.querySelectorAll<Kind>(selector)].filter(
    (found) => found.closest("[hidden]") === null,
  );
}

const texts = (selector: string): string[] => all(selector).map((found) => found.textContent);

function named(label: string, scope = "button"): HTMLElement {
  const found = all(scope).find(
    (held) => held.ariaLabel === label || held.textContent.trim() === label,
  );

  if (found === undefined) throw new Error(`Nothing named ${label}`);

  return found;
}

function lane(kind: "debug" | "test"): string[] {
  return [
    ...(editorRoot()?.querySelectorAll<HTMLSlotElement>(`slot[data-nyte-${kind}]`) ?? []),
  ].flatMap((slot) => {
    const line = slot.closest("[data-column-number]")?.getAttribute("data-column-number") ?? "";

    return slot
      .assignedElements()
      .map((held) => `${line} ${held.querySelector("button")?.ariaLabel ?? ""}`);
  });
}

function gutterCell(line: number): HTMLElement {
  const cell = editorRoot()?.querySelector<HTMLElement>(`[data-column-number="${String(line)}"]`);

  if (cell === undefined || cell === null) throw new Error(`Line ${String(line)} is not drawn`);

  return cell;
}

async function pointAt(line: number): Promise<HTMLButtonElement> {
  gutterCell(line).dispatchEvent(
    new PointerEvent("pointermove", { bubbles: true, composed: true }),
  );

  return until(
    () => {
      const slot = gutterCell(line).querySelector<HTMLSlotElement>("slot[data-nyte-debug]");

      return slot?.assignedElements()[0]?.querySelector("button");
    },
    `the breakpoint control of line ${String(line)}`,
  );
}

async function choose(control: HTMLElement, item: string): Promise<string[]> {
  control.dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, composed: true }),
  );
  await until(() => texts('[role="menuitem"]').some((label) => label.startsWith(item)), item);
  const menu = texts('[role="menuitem"]');

  all('[role="menuitem"]')
    .find((held) => held.textContent.startsWith(item))
    ?.click();
  await until(() => texts('[role="menuitem"]').length === 0, "the menu to close");

  return menu;
}

function stoppedLines(): string[] {
  return [...(editorRoot()?.querySelectorAll("[data-line]:not([data-column-number])") ?? [])]
    .filter((line) => getComputedStyle(line).backgroundImage !== "none")
    .map((line) => line.getAttribute("data-line") ?? "");
}

const summary = (): string => texts(`${PANEL} header [role="status"]`).join(" | ");

const notes = (): string[] => texts(`${PANEL} [role="note"], ${PANEL} [role="alert"]`);

const stack = (): string[] =>
  texts(`${PANEL} [role="group"][aria-label="Call stack"] > *`).map((row) => row.trim());

const values = (group: string): string[] =>
  all(`${PANEL} [role="group"][aria-label="${group}"] [data-slot="row"]`).map((row) =>
    (row.title === "" ? row.textContent : row.title).trim(),
  );

const output = (): string => texts(`${PANEL} [role="log"]`).join("");

const status = (): string => texts('footer [role="status"]').join(" | ");

function inPanel(): Omit<Record<string, unknown>, "output"> & { readonly output: string } {
  return { summary: summary(), notes: notes(), output: output() };
}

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

async function mount(older: boolean, path: string) {
  const engine = fakeEngine(older);
  const host = document.createElement("div");

  host.style.cssText = "width:100vw;height:100vh;";
  document.body.append(host);
  const root = createRoot(host);

  root.render(
    <TooltipProvider>
      <App
        connection={engine.connection}
        folder={FOLDER}
        settings={deviceSettings}
        initialSidebarOpen={false}
        initialTab={{ kind: "file", path }}
      />
    </TooltipProvider>,
  );
  await until(() => editorRoot()?.querySelector('[data-line="8"]'), `the text of ${path}`);

  return {
    engine,
    unmount: () => {
      root.unmount();
      host.remove();
    },
  };
}

async function openPath(path: string): Promise<void> {
  await press("k", PRIMARY);
  const input = await until(
    () => document.querySelector<HTMLInputElement>('[role="dialog"] input'),
    "the command menu",
  );

  await until(() => document.activeElement === input, "the command menu to take focus");
  input.select();
  await type(path);
  await until(
    () => texts('[role="option"]').some((option) => option.includes(path.split("/")[1] ?? "")),
    path,
  );
  await press("Enter");
  await until(
    () =>
      document.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("title") === path,
    `the tab of ${path}`,
  );
  await until(() => editorRoot()?.querySelector('[data-line="3"]'), `the text of ${path}`);
}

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
  debugMemory.set({});
  deviceSettings.chatDocks.set({ [FOLDER]: { shown: false, width: 448, docked: DOCKED, at: 1 } });

  const old = await mount(true, SOURCE);

  gutterCell(18).dispatchEvent(new PointerEvent("pointermove", { bubbles: true, composed: true }));
  await press("F9");
  await press("F5");
  await nextFrame();
  await nextFrame();
  const older = {
    asked: old.engine.methods(),
    lane: lane("debug"),
    toggles: texts("footer button").filter((label) => label.startsWith("Debug")),
    file: all('button[aria-label^="Debug "]').length,
  };

  old.unmount();

  const { engine, unmount } = await mount(false, SOURCE);
  const { asked, answers } = engine;

  try {
    await until(() => asked("debug.adapters").length === 1, "the adapters");
    const unused = engine.methods();

    (await pointAt(18)).click();
    await until(() => lane("debug").some((held) => held.startsWith("18 Clear")), "a breakpoint");
    const menuUnset = await choose(await pointAt(20), "Set Conditional Breakpoint");

    await until(() => document.activeElement?.id.endsWith("Condition"), "the breakpoint’s fields");
    named("Log message", "label").click();
    document.querySelector<HTMLElement>('input[id$="Log message"]')?.focus();
    await type("sum={sum}");
    await shot("breakpoint-fields");
    await enter();
    await until(() => lane("debug").some((held) => held.includes("logs sum")), "a logpoint");
    const menuSet = await choose(await pointAt(18), "Edit Breakpoint");

    await until(() => document.activeElement?.id.endsWith("Condition"), "the breakpoint’s fields");
    await type("i == 1");
    await enter();
    (await pointAt(5)).click();
    (await pointAt(26)).click();
    await until(() => lane("debug").some((held) => held.startsWith("26 Clear")), "a breakpoint");
    await choose(await pointAt(26), "Disable Breakpoint");
    gutterCell(1).dispatchEvent(new PointerEvent("pointerout", { bubbles: true, composed: true }));
    const breakpoints = {
      menuUnset,
      menuSet,
      lane: lane("debug"),
      numbers: [5, 18, 26].map((line) => gutterCell(line).textContent),
      kept: debugMemory.get()[FOLDER]?.breakpoints.map(({ id: _id, ...held }) => held),
    };

    await openPath(TEST);
    await until(() => lane("test").length === 3, "the controls of the tests");
    (await pointAt(8)).click();
    await until(() => lane("debug").length === 1, "a breakpoint on a test’s line");
    const both = { tests: lane("test"), debug: lane("debug") };
    const testMenu = await choose(
      all("[slot^='nyte-test-'] button")[0] ?? document.body,
      "Debug Test",
    );

    await until(() => asked("debug.launch").length === 1, "the launch");
    engine.play("total", 0, 2);
    await until(() => summary().includes("Starting"), "the program to start");
    const starting = { ...inPanel(), menu: testMenu, asked: asked("debug.launch")[0], both };

    engine.play("total", 2, 4);
    await until(() => summary().includes("Stopped"), "the stop");
    await until(() => stoppedLines().length > 0, "the stopped line");
    named("Threads").click();
    await until(() => values("Threads").length > 0, "the threads");
    const items = all(`${PANEL} [aria-label="Variables"] button[aria-expanded]`)[0];

    items?.click();
    await until(() => values("Variables").length > 6, "what is inside items");
    all(`${PANEL} [aria-label="Variables"] button[aria-expanded="false"]`)[1]?.click();
    await until(() => values("Variables").some((row) => row.startsWith("Name")), "a field");
    named("Add a watch expression", "input").focus();
    await type("len(items) * 2");
    await enter();
    await until(() => values("Watch").some((row) => row.includes("= 6")), "the watched value");
    named("Evaluate an expression, which runs in the program", "input").focus();
    await type("item.Name");
    await enter();
    await until(() => output().includes('"cup"'), "the value");
    await type("gone");
    await enter();
    await until(() => output().includes("could not find symbol"), "the refusal");
    const stopped = {
      ...inPanel(),
      lines: stoppedLines(),
      lane: lane("debug"),
      tab: document.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("title"),
      stack: stack(),
      threads: values("Threads"),
      variables: values("Variables"),
      watch: values("Watch"),
      status: status(),
      toolbar: all<HTMLButtonElement>(`${PANEL} [role="toolbar"] button`).map(
        (button) => button.title,
      ),
    };

    named("Threads").click();
    await shot("stopped");
    named("Set discount").click();
    await until(
      () => document.activeElement?.ariaLabel?.startsWith("New value of discount"),
      "the field of the new value",
    );
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.select();
    await type("50");
    await enter();
    await until(() => asked("debug.set").length === 1, "the new value");
    engine.play("total", 4, 5);
    await until(() => values("Variables").includes("discount int = 50"), "the value it has now");
    const set = asked("debug.set")[0];

    all(`${PANEL} [aria-label="Call stack"] [data-slot="row-primary"]`)[1]?.click();
    await until(() => values("Variables").some((row) => row.startsWith("t ")), "the caller’s");
    await until(() => stoppedLines().join() === "10", "the caller’s line");
    const caller = {
      asked: asked("debug.variables").at(-1),
      lane: lane("debug"),
      tab: document.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("title"),
    };

    all(`${PANEL} [aria-label="Call stack"] [data-slot="row-primary"]`)[0]?.click();
    await until(() => stoppedLines().includes("18"), "the place again");
    button("Send to Agent").click();
    await until(() => texts(PANEL).some((held) => held.includes("Sent to agent")), "it to be sent");
    const sent = asked("chats.send");

    await shot("sent");

    button("Close Chat").click();
    await press("F10");
    await until(() => asked("debug.next").length === 1, "the step");
    engine.play("total", 5, 7);
    await until(() => stoppedLines().join() === "13", "the next line");
    const stepped = { asked: asked("debug.next"), summary: summary() };

    answers.refuse = new ServerError("conflict", recorded.stale.message);
    await press(";", PRIMARY + SHIFT);
    await press("F10");
    await until(() => notes().some((note) => note.includes("any more")), "the refusal");
    const refused = { notes: notes(), out: asked("debug.step_out") };

    answers.refuse = undefined;
    const line = await until(
      () => editorRoot()?.querySelector<HTMLElement>("[contenteditable='true']"),
      "the text",
    );

    line.focus();
    await type("/");
    await send({ key: "Enter", ...KEYS["Enter"], text: "\r" });
    await until(() => notes().some((note) => note.includes("has changed")), "the note");
    await until(() => stoppedLines().join() === "14", "the stopped line to move");
    (await pointAt(12)).click();
    await until(() => lane("debug").some((held) => held.startsWith("12 Clear")), "a breakpoint");
    const edited = { notes: notes(), lane: lane("debug"), lines: stoppedLines() };

    await shot("changed");
    engine.goAway();
    await until(() => notes().some((note) => note.includes("away")), "the server to be away");
    const away = {
      notes: notes(),
      on: all<HTMLButtonElement>(`${PANEL} [role="toolbar"] button`)
        .filter((held) => held.getAttribute("aria-disabled") !== "true" && !held.disabled)
        .map((held) => held.ariaLabel),
    };

    engine.comeBack();
    engine.play("total", 7, 8);
    await until(() => !notes().some((note) => note.includes("away")), "the server to be back");
    await press("F5");
    await until(() => asked("debug.continue").length === 1, "the program to go on");
    engine.play("total", 8);
    await until(() => summary().includes("Ended"), "the end");
    const ended = { ...inPanel(), lines: stoppedLines(), status: status() };

    await shot("ended");
    answers.launch = "crash";
    button("Debug Again").click();
    await until(() => asked("debug.launch").length === 2, "the launch again");
    engine.play("crash", 0);
    await until(() => summary().includes("Stopped"), "the panic");
    const crash = { ...inPanel(), stack: stack(), saved: asked("documents.save") };

    await shot("crash");
    named("Breakpoints 6").click();
    const fatal = await until(
      () => all(`${PANEL} [aria-label="Exceptions to stop at"] [role="checkbox"]`)[1],
      "the exceptions",
    );

    fatal.click();
    await until(() => asked("debug.exceptions").length === 2, "the exceptions to be chosen");
    const run = await choose(await pointAt(29), "Run to Line 29");

    await until(() => asked("debug.continue").length === 2, "the program to run to the line");
    const chosen = {
      labels: texts(`${PANEL} [aria-label="Exceptions to stop at"] label`),
      exceptions: asked("debug.exceptions"),
      run,
      to: asked("debug.continue").at(-1),
      summary: summary(),
    };

    await press("F5", SHIFT);
    await until(() => asked("debug.stop").length > 0, "the end that was asked for");
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the event is the server's own, recorded
    engine.say(recorded.crashEnd as DebugSession);
    await until(() => summary().includes("Ended by you"), "the program to end");
    const stoppedByOwner = summary();

    answers.launch = "together";
    button("Debug Again").click();
    engine.play("together", 0);
    await until(() => summary().includes("Stopped"), "the stop of one of several threads");
    named("Threads").click();
    await until(() => values("Threads").length > 5, "the threads");
    const together = {
      stops: field(asked("debug.launch")[2], "stops"),
      ...inPanel(),
      threads: values("Threads").slice(0, 3),
    };

    all(`${PANEL} [aria-label="Threads"] [data-slot="row-primary"]`)[7]?.click();
    await until(
      () => asked("debug.variables").some((params) => field(params, "thread") === 34),
      "a thread",
    );
    const thread = { asked: asked("debug.variables").at(-1), stack: stack() };

    await shot("threads");
    named("Threads").click();
    engine.forget("together");
    await until(() => summary().includes("Lost"), "the server that forgot it");
    const lost = inPanel();

    answers.launch = "never";
    button("Debug Again").click();
    engine.play("never", 0);
    await until(() => summary().includes("never stopped"), "the end without a stop");
    const never = inPanel();

    await shot("never-stopped");
    answers.launch = "broken";
    button("Debug Again").click();
    engine.play("broken", 0);
    await until(() => summary().includes("Didn"), "the program that does not build");
    const broken = inPanel();

    button("Clear").click();
    await openPath(CART);
    await until(() => texts(PANEL).some((held) => held.includes("is not installed")), "the offer");
    named("Debug cart.ts").click();
    await until(() => summary().includes("Not installed"), "nothing to start");
    const offer = { summary: summary(), text: texts(`${PANEL} [aria-label="Install js-debug"]`) };

    button("Download js-debug (1.3 MB)").click();
    await until(() => notes().some((note) => note.includes("Couldn")), "the failure");
    const failed = notes();

    await shot("not-installed");
    await openPath(PRICE);
    (await pointAt(8)).click();
    await until(() => lane("debug").some((held) => held.startsWith("8 Clear")), "a breakpoint");
    await press("w", PRIMARY);
    await until(
      () => document.querySelector(`[role="tab"][title="${PRICE}"]`) === null,
      "the tab to close",
    );
    answers.install = () => {
      answers.adapters = recorded.adapters;

      return recorded.installed;
    };
    answers.launch = "moved";
    button("Download js-debug (1.3 MB)").click();
    await until(() => asked("debug.launch").length === 6, "the launch once it is installed");
    engine.play("moved", 0);
    await until(() => summary().includes("Stopped"), "the stop in a script");
    await until(() => lane("debug").some((held) => held.includes("stops at line 9")), "it to move");
    await until(() => lane("debug").some((held) => held.includes("is stopped here")), "the stop");
    const moved = {
      asked: asked("debug.launch").at(-1),
      installs: asked("debug.install").length,
      tab: document.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("title"),
      takesTyping: document.activeElement?.closest('[role="tabpanel"]') !== null,
      ...inPanel(),
      lane: lane("debug"),
      stack: stack(),
    };

    await shot("moved");
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the sessions are the server's own, recorded
    const kept = recorded.kept.sessions as DebugSession[];

    engine.list([...engine.events("moved").slice(-1), ...kept]);
    await until(() => status().includes("1 program stopped"), "the chat’s program");
    const listed = { status: status(), programs: values("Programs under the debugger") };

    all(
      `${PANEL} [aria-label="Programs under the debugger"] [data-slot="row-primary"]`,
    )[0]?.click();
    engine.play("chats", 0);
    await until(() => summary().includes(TITLE), "the chat’s program in the panel");
    await until(() => stoppedLines().join() !== "", "where the chat left it");
    const chats = {
      ...inPanel(),
      others: values("Programs under the debugger"),
      actions: texts(`${PANEL} header button`).filter((label) => label !== ""),
      lines: stoppedLines(),
    };

    await shot("chat");
    const taken = engine.events("chats").at(-1);

    if (taken !== undefined) {
      const { chat: _chat, ...rest } = taken;

      engine.say(rest);
    }
    await until(() => !summary().includes(TITLE), "it to be the owner’s");
    const handed = { summary: summary(), notes: notes() };

    button("Leave Program").click();
    await until(() => summary().includes("cart.ts"), "the window’s own program again");
    const before = asked("debug.stop").length;

    unmount();
    const closing = asked("debug.stop").slice(before);

    return JSON.stringify({
      older,
      unused,
      breakpoints,
      starting,
      stopped,
      set,
      caller,
      sent,
      stepped,
      refused,
      edited,
      away,
      ended,
      crash,
      chosen,
      stoppedByOwner,
      together,
      thread,
      lost,
      never,
      broken,
      offer,
      failed,
      moved,
      listed,
      chats,
      handed,
      closing,
    } satisfies Record<string, unknown>);
  } finally {
    unmount();
    deviceSettings.chatDocks.set({});
    debugMemory.set({});
  }
}

function button(label: string): HTMLElement {
  return named(label);
}
