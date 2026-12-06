import { selectSession, tabPanes } from "../../../test/panes.ts";
import "../../../test/window-bridge.ts";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterContextProvider } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { SdkError } from "@nyte-ai/sdk";
import type {
  Delivery,
  Execution,
  HeldMessage,
  MessageId,
  ModelCatalogView,
  QueuedMessage,
  ReleaseOutcome,
  SessionView,
  StopOutcome,
  UserContent,
} from "@nyte-ai/sdk";
import type { Chat, LinkState } from "@nyte-ai/sdk/client";
import { asId, asSeq } from "@nyte-ai/schema";
import type { HostState } from "../../contract/nyte.ts";
import type { TabPanes } from "../../tabs/window-store.ts";
import { PaneControllerProvider } from "../../panes/pane-context.tsx";
import { SessionDndProvider } from "../../panes/session-dnd.tsx";
import { keys, queryClient } from "../../data/query-client.ts";
import { SessionScreen } from "../../shell/session-screen.tsx";
import { createAppRouter } from "../../shell/routes.tsx";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import "../../theme/tokens.stylex.ts";
import "../../theme/global.css";
import {
  installScripted,
  scriptedConnection,
  viewStream,
} from "../../../test/scripted-connection.ts";
import type { ViewStream } from "../../../test/scripted-connection.ts";
import { sessionRow, sessionView } from "../../../test/view-fixtures.ts";
import { errorMessage } from "../../contract/errors.ts";
import { persistedDraft } from "../../panes/composer-draft.ts";

type Delivered = Awaited<Awaited<ReturnType<Chat["send"]>>["delivered"]>;

interface Probe {
  readonly stage: HTMLElement;
  readonly panes: TabPanes;
  readonly region: HTMLElement;
  readonly editor: HTMLElement;
  readonly button: (name: string) => HTMLButtonElement | null;
  readonly stored: () => string;
  readonly revisit: (meanwhile: () => Promise<void>) => Promise<Probe>;
}

interface ComposerState {
  readonly name: string;
  readonly views: readonly SessionView[] | ViewStream;
  readonly draft?: string;
  readonly check: (probe: Probe) => readonly string[] | Promise<readonly string[]>;
}

const QUEUED_TEXT = "Then run the tests.";

const KEPT_DRAFT = "Keep this draft.";

const SENT = "hello";

const LIVE: Execution = {
  kind: "live",
  run: {
    id: asId<"run">("run"),
    head: asId<"head">("main"),
    startedAt: 0,
    attempt: 1,
    origin: { kind: "input", message: asId<"message">("prompt") },
  },
  phase: "responding",
  stopping: false,
};

function queued(id: string, content: string): QueuedMessage {
  return {
    id: asId<"message">(id),
    turn: asId<"turn">(`loose:${id}`),
    at: 1,
    kind: "user",
    content,
    source: { kind: "user" },
    delivery: "queue",
    status: {
      kind: "pending",
      schedule: { kind: "next-turn", reason: "requested" },
      covered: true,
    },
    siblings: { index: 0, count: 1, ids: [] },
  };
}

const OPEN: LinkState = {
  kind: "open",
  since: 0,
  version: "0.0.0",
  startedAt: 0,
  match: { kind: "current" },
};

const link = viewStream<LinkState>(OPEN);

const calls: string[] = [];

const saves: { readonly content: UserContent; readonly delivery: Delivery | undefined }[] = [];

let saveGate: Promise<void> = Promise.resolve();

const stops: PromiseWithResolvers<StopOutcome<never>>[] = [];

const sends: { readonly content: UserContent; readonly refuse: () => void }[] = [];

let renderFailure: unknown;

function heldMessage(message: MessageId): HeldMessage {
  let released = false;

  const release = async (): Promise<ReleaseOutcome> => {
    if (!released) calls.push(`release ${message}`);
    released = true;

    return { kind: "released" };
  };

  return {
    kind: "held",
    message,
    lost: new Promise(() => undefined),
    save: async (content, options) => {
      calls.push(`save ${message}`);
      saves.push({ content, delivery: options?.delivery });
      await saveGate;
      released = true;

      return { kind: "revised" };
    },
    release,
    async [Symbol.asyncDispose]() {
      await release();
    },
  };
}

async function until<T>(
  read: () => T | null | undefined,
  what: string,
  seen: () => string = () => "",
): Promise<T> {
  const deadline = performance.now() + 5000;

  for (;;) {
    if (renderFailure !== undefined) {
      throw renderFailure instanceof Error
        ? renderFailure
        : new Error(errorMessage(renderFailure), { cause: renderFailure });
    }
    const value = read();

    if (value !== null && value !== undefined) return value;

    if (performance.now() > deadline) throw new Error(`Timed out waiting for ${what}${seen()}`);
    await new Promise<void>((resolve) => window.setTimeout(resolve, 10));
  }
}

function painted(): Promise<void> {
  return new Promise((resolve) =>
    window.requestAnimationFrame(() => window.setTimeout(() => resolve(), 0)),
  );
}

const inert = (button: HTMLButtonElement | null): boolean =>
  button !== null && (button.disabled || button.getAttribute("aria-disabled") === "true");

function press(target: Element | null, key: string, modifiers: KeyboardEventInit = {}): void {
  target?.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers }),
  );
}

function blur(): void {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

function written({ editor }: Pick<Probe, "editor">): string {
  const text = editor.innerText;

  return text === "\n" ? "" : text;
}

async function pressStop({ region, editor, button }: Probe): Promise<readonly string[]> {
  const failures: string[] = [];

  const busy = (): true | null =>
    button("Stop response")?.getAttribute("aria-busy") === "true" ? true : null;

  const sent = stops.length;
  button("Stop response")?.click();
  await until(busy, "Stop to show it is stopping once pressed");
  button("Stop response")?.click();
  press(editor, "Escape");
  await painted();

  if (stops.length !== sent + 1) failures.push(`${String(stops.length - sent)} stops, not 1`);

  link.push({ kind: "away", since: 0, retryAt: 0, reason: "lost" });
  await until(() => (busy() === null ? true : null), "the pending Stop to clear with the link");
  button("Stop response")?.click();
  await until(() => (stops.length === sent + 2 ? true : null), "Stop to be sent again");

  if (busy() !== true) failures.push("the second Stop does not show it is stopping");
  stops[sent]?.reject(new SdkError("unavailable", "The Nyte host abandoned the request."));
  await painted();
  await painted();

  if (busy() !== true || region.querySelector("[role='alert']") !== null) {
    failures.push("the Stop a later press replaced reported its failure");
  }

  stops.at(-1)?.reject(new SdkError("unavailable", "The connection is closed."));
  await until(
    () =>
      busy() === null &&
      Array.from(region.querySelectorAll("[role='alert']")).some(
        (alert) => alert.textContent === "Couldn't stop the response: The connection is closed.",
      )
        ? true
        : null,
    "a failed Stop to clear and say so",
  );
  link.push(OPEN);

  return failures;
}

async function editQueuedMessage({ region, editor, button }: Probe): Promise<readonly string[]> {
  const failures: string[] = [];

  const check = (ok: boolean, failure: string): void => {
    if (!ok) failures.push(failure);
  };

  const editButton = (row: string) =>
    region.querySelector<HTMLButtonElement>(
      `[data-queue-row='${row}'] button[aria-label='Edit queued message']`,
    );

  const reads = (text: string) =>
    until(
      () => (editor.innerText === text ? true : null),
      `the composer to read "${text}"`,
      () => `; it reads "${editor.innerText}"`,
    );

  const called = (from: number, call: string, after: string) =>
    until(() => (calls.slice(from).includes(call) ? true : null), `"${call}" after ${after}`);

  let mark = calls.length;
  editButton("first")?.click();
  await reads(QUEUED_TEXT);
  await called(mark, "hold first", "Edit");
  check(
    region.querySelector("[data-composer-frame] [role='status']")?.textContent ===
      "Editing queued message",
    "no editing indicator",
  );
  check(inert(editButton("second")), "another row's Edit is open during an edit");

  mark = calls.length;
  press(editor, "Escape");
  await reads(KEPT_DRAFT);
  await called(mark, "release first", "Esc");

  editButton("first")?.click();
  await reads(QUEUED_TEXT);
  document.execCommand("insertText", false, " Then lint.");
  await reads(`${QUEUED_TEXT} Then lint.`);
  const save = Promise.withResolvers<void>();
  saveGate = save.promise;
  press(editor, "Enter");
  await until(
    () => (button("Send message")?.getAttribute("aria-busy") === "true" ? true : null),
    "the save to start",
  );
  document.execCommand("insertText", false, " Typed while saving.");
  await painted();
  await painted();
  check(
    editor.innerText === `${QUEUED_TEXT} Then lint.`,
    `typing while saving changed the edit to "${editor.innerText}"`,
  );
  save.resolve();
  await reads(KEPT_DRAFT);
  check(document.activeElement === editor, "the composer lost focus after saving");
  const saved = saves.at(-1);
  check(
    saved?.content === `${QUEUED_TEXT} Then lint.` && saved.delivery === "queue",
    "saving did not revise the queued message",
  );

  return failures;
}

async function refuseSend(probe: Probe): Promise<readonly string[]> {
  const failures: string[] = [];

  const check = (ok: boolean, failure: string): void => {
    if (!ok) failures.push(failure);
  };

  const reads = (shown: Probe, text: string) =>
    until(
      () => (written(shown) === text ? true : null),
      `the composer to read "${text}"`,
      () => `; it reads "${written(shown)}"`,
    );

  const alert = (shown: Probe) => shown.region.querySelector("[role='alert']");

  const restore = (shown: Probe) =>
    Array.from(alert(shown)?.querySelectorAll("button") ?? []).find(
      (button) => button.textContent === "Restore Draft",
    );

  probe.editor.focus();
  document.execCommand("insertText", false, SENT);
  await reads(probe, SENT);
  await painted();
  press(probe.editor, "Enter");
  await until(() => (sends.length > 0 ? true : null), "the send");
  await reads(probe, "");
  document.execCommand("insertText", false, "next");
  await reads(probe, "next");

  const shown = await probe.revisit(async () => {
    sends.at(-1)?.refuse();
    await painted();
    await painted();
  });

  await until(() => restore(shown), "Restore Draft in the reopened chat");
  check(
    alert(shown)?.textContent?.startsWith("Couldn't send the message") === true,
    `the notice reads "${alert(shown)?.textContent ?? ""}"`,
  );
  check(written(shown) === "next", `the composer reads "${written(shown)}"`);
  check(shown.stored() === "next", `the window keeps "${shown.stored()}"`);

  const restored = `${SENT}\nnext`;
  restore(shown)?.click();
  await reads(shown, restored);
  check(restore(shown) === undefined, "Restore Draft outlives the restore");
  check(alert(shown) !== null, "the notice left with the restore");
  check(shown.stored() === restored, `after Restore the window keeps "${shown.stored()}"`);

  return failures;
}

async function openModelPicker(editor: HTMLElement): Promise<readonly string[]> {
  const menu = () => document.querySelector("[role='dialog'][aria-label='Model']");

  const trigger = editor
    .closest("[data-composer-frame]")
    ?.querySelector("button[aria-keyshortcuts]");

  if (trigger?.getAttribute("aria-keyshortcuts") !== "Control+/") {
    return ["the model button does not advertise Ctrl+/"];
  }

  for (const start of ["the composer", "no field"]) {
    if (start === "no field") blur();
    else editor.focus();
    press(document.activeElement, "/", { ctrlKey: true });
    await until(
      () => (menu()?.contains(document.activeElement) === true ? true : null),
      `Ctrl+/ from ${start} to open the model picker`,
    );
    press(document.activeElement, "Escape");
    await until(
      () => (menu() === null && document.activeElement === editor ? true : null),
      `closing the picker opened from ${start} to return focus to the composer`,
    );
  }

  return [];
}

async function keyboard({
  stage,
  panes,
  region,
  editor,
  button,
}: Probe): Promise<readonly string[]> {
  const failures = [...(await openModelPicker(editor))];

  blur();
  press(document.body, "v", { ctrlKey: true });

  if (document.activeElement !== editor) failures.push("Ctrl+V outside a field left the composer");
  const clipboard = new DataTransfer();
  clipboard.setData("text/plain", " Pasted.");
  editor.dispatchEvent(
    new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }),
  );
  await until(
    () => (editor.innerText === `${KEPT_DRAFT} Pasted.` ? true : null),
    "the paste to land in the composer",
  );

  keyViews.push({
    ...sessionView({ execution: LIVE, queue: [queued("waiting", QUEUED_TEXT)] }),
    seq: asSeq(2),
  });
  await until(() => region.querySelector("[data-queue-row='waiting']"), "the queued message");
  editor.focus();
  document.execCommand("selectAll");
  document.execCommand("delete");
  await until(
    () => (written({ editor }) === "" && button("Send message") === null ? true : null),
    "the empty draft to draw",
  );
  const sent = sends.length;
  const mark = calls.length;
  const steered = () => calls.slice(mark).find((call) => call.startsWith("revise"));
  document.execCommand("insertText", false, "Now.");
  await Promise.resolve();
  press(editor, "Enter");
  await until(
    () => (sends.length > sent || steered() !== undefined ? true : null),
    "Enter to do something",
  );
  const content = sends.at(-1)?.content;

  if (steered() !== undefined || content !== "Now.") {
    failures.push(`Enter right after "Now." did ${steered() ?? `send ${JSON.stringify(content)}`}`);
  }

  flushSync(() => panes.window.newChat(panes.tabId));

  return [
    ...failures,
    ...(await openModelPicker(
      await until(
        () => stage.querySelector<HTMLElement>("[data-placeholder^='Ask Nyte']"),
        "the new chat's editor",
      ),
    )),
  ];
}

async function sendTwice(probe: Probe): Promise<readonly string[]> {
  const failures: string[] = [];
  const first = sends.length;

  for (const text of ["First.", "Second."]) {
    probe.editor.focus();
    document.execCommand("insertText", false, text);
    await until(() => (written(probe) === text ? true : null), `the composer to read "${text}"`);
    await painted();
    press(probe.editor, "Enter");

    try {
      await until(() => (written(probe) === "" ? true : null), `"${text}" to leave the composer`);
    } catch (error) {
      failures.push(errorMessage(error));
    }
  }

  await painted();

  if (sends.length !== first + 2) failures.push(`${String(sends.length - first)} sends, not 2`);

  if (probe.button("Send message")?.getAttribute("aria-busy") === "true") {
    failures.push("Send stays busy while the journal holds the messages");
  }

  sends.splice(first);

  return failures;
}

const keyViews = viewStream(sessionView());

const STATES: readonly ComposerState[] = [
  { name: "stop-pressed", views: [sessionView({ execution: LIVE })], check: pressStop },
  {
    name: "queued-edit",
    views: [
      sessionView({
        execution: LIVE,
        queue: [queued("first", QUEUED_TEXT), queued("second", "And open a PR.")],
      }),
    ],
    draft: KEPT_DRAFT,
    check: editQueuedMessage,
  },
  { name: "keys", views: keyViews, draft: KEPT_DRAFT, check: keyboard },
  { name: "sending", views: [sessionView()], check: sendTwice },
  { name: "refused", views: [sessionView({ execution: LIVE })], check: refuseSend },
  {
    name: "loading",
    views: [],
    check: ({ editor, button }) => [
      ...(editor.getAttribute("aria-disabled") === "true"
        ? ["editor refuses input before the view"]
        : []),
      ...(inert(button("Add to message")) ? ["Add is dead before the view"] : []),
    ],
  },
];

const stateSession = (state: ComposerState) => asId<"session">(`composer-${state.name}`);

installScripted(
  scriptedConnection({
    sessions: STATES.map((state) =>
      sessionRow(stateSession(state), { name: `Composer ${state.name}` }),
    ),
    views: new Map(STATES.map((state) => [stateSession(state), state.views])),
    send: () => async (content, options) => {
      const delivered = Promise.withResolvers<Delivered>();

      sends.push({
        content,
        refuse: () => delivered.reject(new SdkError("invalid", "The host refused the message.")),
      });

      return {
        id: options?.id ?? asId<"receipt">(crypto.randomUUID()),
        delivered: delivered.promise,
      };
    },
    session: () => ({
      hold: async (message) => {
        calls.push(`hold ${message}`);
        return heldMessage(message);
      },
      revise: async (message) => {
        calls.push(`revise ${message}`);

        return { kind: "revised" };
      },
      run: (run) => ({
        id: run,
        stop: () => {
          const stop = Promise.withResolvers<StopOutcome<never>>();
          stops.push(stop);

          return stop.promise;
        },
        settled: () => new Promise(() => undefined),
      }),
    }),
    link,
  }),
);

function Stage({
  state,
  panes,
  shown,
}: {
  readonly state: ComposerState;
  readonly panes: TabPanes;
  readonly shown: boolean;
}): ReactElement {
  const [router] = useState(() =>
    createAppRouter({
      history: createMemoryHistory({ initialEntries: [`/session/${stateSession(state)}`] }),
    }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <RouterContextProvider router={router}>
        <TooltipProvider delay={0} closeDelay={0} timeout={0}>
          <PaneControllerProvider panes={panes}>
            <SessionDndProvider>{shown && <SessionScreen />}</SessionDndProvider>
          </PaneControllerProvider>
        </TooltipProvider>
      </RouterContextProvider>
    </QueryClientProvider>
  );
}

async function probeStage(
  stage: HTMLElement,
  panes: TabPanes,
  state: ComposerState,
  draw: (shown: boolean) => void,
): Promise<Probe> {
  const region = await until(
    () => stage.querySelector<HTMLElement>("[data-composer-region]"),
    "the composer",
  );

  const editor = await until(
    () => region.querySelector<HTMLElement>("[data-placeholder]"),
    "the editor",
  );

  return {
    stage,
    panes,
    region,
    editor,
    button: (name) => region.querySelector<HTMLButtonElement>(`button[aria-label='${name}']`),
    stored: () => persistedDraft(panes.viewState.readSession(stateSession(state)).draft).draft,
    revisit: async (meanwhile) => {
      flushSync(() => draw(false));
      await until(() => (region.isConnected ? null : true), "the composer to leave");
      await painted();
      await meanwhile();
      flushSync(() => draw(true));

      return probeStage(stage, panes, state, draw);
    },
  };
}

async function checkState(host: HTMLElement, state: ComposerState): Promise<readonly string[]> {
  const stage = document.createElement("div");
  stage.style.cssText =
    "position:relative;display:flex;flex-direction:column;justify-content:flex-end;width:760px;height:560px;";
  host.replaceChildren(stage);
  renderFailure = undefined;

  const root = createRoot(stage, {
    onUncaughtError: (error) => {
      renderFailure = error;
    },
  });

  const panes = tabPanes();
  selectSession(panes, stateSession(state));
  const draw = (shown: boolean): void =>
    root.render(<Stage state={state} panes={panes} shown={shown} />);

  try {
    flushSync(() => draw(true));
    const probe = await probeStage(stage, panes, state, draw);

    if (state.draft !== undefined) {
      await painted();
      probe.editor.focus();
      document.execCommand("insertText", false, state.draft);
    }

    await painted();
    await painted();

    return await state.check(probe);
  } finally {
    flushSync(() => root.unmount());
  }
}

export async function run(): Promise<string> {
  const failures: string[] = [];
  const host = document.createElement("div");
  document.body.append(host);

  try {
    for (const state of STATES) {
      queryClient.clear();
      queryClient.setQueryData(keys.host, { workspace: undefined } satisfies HostState);
      queryClient.setQueryData(keys.modelCatalog("initial"), {
        generation: asId<"catalog-generation">("initial"),
        providers: [],
        default: { provider: "test", id: "test" },
      } satisfies ModelCatalogView);
      queryClient.setQueryData(keys.mentionFiles(undefined), []);

      try {
        for (const failure of await checkState(host, state)) {
          failures.push(`${state.name}: ${failure}`);
        }
      } catch (error) {
        failures.push(`${state.name}: ${errorMessage(error)}`);
      }
    }

    return failures.length === 0 ? "passed" : failures.join("\n");
  } finally {
    host.remove();
    queryClient.clear();
  }
}

applyDisplayMode("light");
