import type { Connection } from "@nyte-ai/sdk/connect";
import type { DebugStop } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import { errorMessage } from "../../shared/error-message.ts";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffectEvent, useState, useSyncExternalStore } from "react";
import { sendToDock } from "./send-to-dock.ts";
import type { SendDock } from "./send-to-dock.ts";
import { cursorStore } from "./cursors.ts";
import { takesQuestions, underDebugger } from "./debug-program.ts";
import type { DebugMove } from "./debug-program.ts";
import { stopKey, stopMessage } from "./debug-text.ts";
import { sayTooMany } from "./debug-view.tsx";
import { Debugger } from "./debugger.ts";
import type { DocumentHandle } from "./document-handle.ts";
import { baseName } from "./format.ts";
import { testAt } from "./test-runs.ts";
import type { TestFile, TestRuns } from "./test-runs.ts";

/** Which commands of the debugger have something to act on. */
export interface DebugCommands {
  readonly state: "none" | "running" | "stopped";
  readonly ran: boolean;
}

interface WindowDebugInput {
  readonly connection: Connection;
  readonly folder: string;
  readonly runs: TestRuns;
  readonly path: string | null;
  readonly cursorSlot: string | undefined;
  readonly document: () => DocumentHandle | undefined;
  readonly chat: SendDock;
  readonly onToggle: () => void;
  /** The program that is shown changed to another, or one is on its way. */
  readonly onShow: () => void;
  readonly onStop: (path: string, line: number) => void;
}

const NONE: DebugCommands = { state: "none", ran: false };

/** A window's debugger, with what its commands and its keys do. */
export function useWindowDebug(input: WindowDebugInput): {
  readonly debug: Debugger;
  /** Undefined against a server that lacks what the editor needs of the debugger. */
  readonly commands: DebugCommands | undefined;
  readonly actions: Readonly<Record<string, () => void>>;
  readonly send: (stop: DebugStop) => Promise<void>;
} {
  const { connection, folder, runs, path, cursorSlot, chat, onToggle } = input;
  const onStop = useEffectEvent(input.onStop);
  const onShow = useEffectEvent(input.onShow);
  const [debug] = useState(
    () =>
      new Debugger({
        connection,
        folder,
        documents: runs,
      }),
  );
  const state = useSyncExternalStore(debug.subscribe, debug.get);
  const supported = useSyncExternalStore(connection.state.subscribe, () => debug.supported);

  useMountEffect(() => {
    let was = debug.get();
    const unsubscribe = debug.subscribe(() => {
      const now = debug.get();

      if (
        now.shown?.program !== was.shown?.program ||
        (now.launching !== undefined && now.launching !== was.launching)
      ) {
        if (now.shown !== undefined || now.launching !== undefined) onShow();
      }
      was = now;
    });
    const stop = debug.start((at, line) => onStop(at, line));

    return () => {
      unsubscribe();
      stop();
    };
  });

  const line = (): number | undefined =>
    cursorSlot === undefined ? undefined : cursorStore.get(cursorSlot)?.line;
  const program = state.shown?.program;
  const shown = state.now;
  const live = shown !== undefined && underDebugger(shown);
  const move = (kind: DebugMove) => (): void => void program?.move(kind);
  const atCursor = (act: (line: number) => void) => (): void => {
    const at = line();

    if (path === null || at === undefined) return;
    if (debug.adapter(path) === undefined) sayNotDebugged(path);
    else act(at);
  };

  return {
    debug,
    commands: supported
      ? {
          ...NONE,
          state: live ? (takesQuestions(shown) ? "stopped" : "running") : "none",
          ran: state.last !== undefined,
        }
      : undefined,
    actions: supported
      ? {
          "debug-go": () => {
            if (live) move("continue")();
            else if (path !== null) void debugAt(debug, runs, path, line());
          },
          "debug-test": () => {
            if (path !== null) void debugTestAt(debug, runs, path, line());
          },
          "debug-file": () => {
            if (path !== null) void debugAt(debug, runs, path, undefined);
          },
          "debug-last": () => void debug.again(),
          "debug-pause": () => void program?.pause(),
          "debug-step-over": move("next"),
          "debug-step-into": move("step_in"),
          "debug-step-out": move("step_out"),
          "debug-stop": () => void debug.end(),
          "debug-run-to-cursor": atCursor((at) => {
            if (path !== null) void debug.runTo(path, at);
          }),
          "toggle-breakpoint": atCursor((at) => {
            if (input.document()?.debug()?.toggle(at) === false) sayTooMany();
          }),
          "edit-breakpoint": atCursor((at) => input.document()?.debug()?.edit(at)),
          "toggle-debug": onToggle,
        }
      : {},
    send: (stop) => sendStop({ connection, folder, debug, chat }, stop),
  };
}

function sayNotDebugged(path: string): void {
  toast.add({
    title: `${baseName(path)} can’t be debugged`,
    description: "No debug adapter debugs files with this name.",
  });
}

async function listTests(
  runs: Pick<TestRuns, "listNow">,
  path: string,
): Promise<{ readonly file: TestFile | undefined } | undefined> {
  try {
    return { file: await runs.listNow(path) };
  } catch (cause: unknown) {
    toast.add({
      type: "error",
      title: `Couldn’t list the tests in ${baseName(path)}`,
      description: errorMessage(cause),
    });

    return undefined;
  }
}

export async function debugAt(
  debug: Pick<Debugger, "adapter" | "launch">,
  runs: Pick<TestRuns, "listNow">,
  path: string,
  line: number | undefined,
): Promise<void> {
  if (debug.adapter(path) === undefined) {
    sayNotDebugged(path);

    return;
  }
  const listed = await listTests(runs, path);

  if (listed === undefined) return;
  const { file } = listed;
  const test = line === undefined ? undefined : testAt(file, line);

  if (test !== undefined) {
    await debug.launch({ kind: "test", path, test: { name: test.name, run: test.run } });
  } else if (file !== undefined && file.tests.length > 0) {
    await debug.launch({
      kind: "test",
      path,
      ...(file.run === undefined ? {} : { test: { name: baseName(path), run: file.run } }),
    });
  } else await debug.launch({ kind: "program", path });
}

async function debugTestAt(
  debug: Debugger,
  runs: TestRuns,
  path: string,
  line: number | undefined,
): Promise<void> {
  const listed = await listTests(runs, path);

  if (listed === undefined) return;
  const test = line === undefined ? undefined : testAt(listed.file, line);

  if (test === undefined) {
    toast.add({
      title: "No test at the cursor",
      description: "Put the cursor in a test, or debug the file.",
    });
  } else await debug.launch({ kind: "test", path, test: { name: test.name, run: test.run } });
}

export async function sendStop(
  {
    connection,
    folder,
    debug,
    chat,
  }: { readonly connection: Pick<Connection, "call">; readonly debug: Debugger } & Pick<
    WindowDebugInput,
    "chat" | "folder"
  >,
  stop: DebugStop,
): Promise<void> {
  const { shown } = debug.get();

  if (!chat.dock.open) chat.show();
  if (shown === undefined) return;
  const { chosen } = shown.program.get();

  await shown.program.listed();
  const state = shown.program.get();

  if (
    debug.get().shown?.program !== shown.program ||
    state.stop?.number !== stop.number ||
    state.chosen !== chosen
  ) {
    throw new Error(
      "The program or its frame changed before the variables were there. Nothing was sent.",
    );
  }

  const text = stopMessage({ state, stop, target: shown.target, changed: debug.get().changed });

  if (await sendToDock({ connection, folder, chat }, text)) {
    debug.sentStop(stopKey(state.session, stop));
  }
}
