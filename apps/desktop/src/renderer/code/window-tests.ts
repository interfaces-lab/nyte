import type { Connection } from "@nyte-ai/sdk/connect";
import type { TestsFailure } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffectEvent, useState, useSyncExternalStore } from "react";
import { NO_CHAT } from "../shared/add-to-chat.ts";
import type { DockMemory } from "./chat-dock-state.ts";
import { cursorStore } from "./cursors.ts";
import { unavailableReason } from "../language/engine.ts";
import { baseName } from "./format.ts";
import { needsLook, testAt, TestRuns } from "./test-runs.ts";
import type { TestCommands, TestFile } from "./test-runs.ts";

interface WindowTestsInput {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string | null;
  readonly cursorSlot: string | undefined;
  readonly chat: { readonly dock: Pick<DockMemory, "open" | "shows">; readonly show: () => void };
  readonly onToggle: () => void;
  /** A run ended with something to look at. */
  readonly onShow: () => void;
}

/** A window's tests, with what its commands and its keys do. */
export function useWindowTests(input: WindowTestsInput): {
  readonly runs: TestRuns;
  /** Undefined against a server that can't list and follow tests. */
  readonly commands: TestCommands | undefined;
  readonly actions: Readonly<Record<string, () => void>>;
  readonly send: (failure: TestsFailure) => Promise<void>;
} {
  const { connection, folder, path, cursorSlot, chat, onToggle } = input;
  const [runs] = useState(() => new TestRuns(connection, folder));
  const commands = useSyncExternalStore(runs.subscribe, runs.commands);
  const supported = useSyncExternalStore(connection.state.subscribe, () => runs.supported);
  const onShow = useEffectEvent(input.onShow);

  useMountEffect(() => {
    let shown = runs.get().run;
    const unsubscribe = runs.subscribe(() => {
      const { run } = runs.get();

      if (run === shown || run === undefined || run.phase === "running") return;
      shown = run;
      if (needsLook(run) || run.asked.cover) onShow();
    });

    return () => {
      unsubscribe();
      runs.stop();
    };
  });

  return {
    runs,
    commands: supported ? commands : undefined,
    actions: supported
      ? {
          "run-test": () => {
            const cursor = cursorSlot === undefined ? undefined : cursorStore.get(cursorSlot);

            if (path !== null && cursor !== undefined) void runTestAt(runs, path, cursor.line);
          },
          "run-file-tests": () => {
            if (path !== null) void runTestsIn(runs, path, false);
          },
          "cover-file-tests": () => {
            if (path !== null) void runTestsIn(runs, path, true);
          },
          "run-last-tests": () => void runs.again(),
          "stop-tests": () => runs.stop(),
          "clear-coverage": () => runs.clearCoverage(),
          "toggle-tests": onToggle,
        }
      : {},
    send: (failure) => sendFailure({ connection, runs, chat }, failure),
  };
}

async function runTestAt(runs: TestRuns, path: string, line: number): Promise<void> {
  const file = await runs.list(path);
  const test = testAt(file, line);

  if (test !== undefined) {
    await runs.start({ path, test: { name: test.name, run: test.run }, cover: false });
  } else if (hasNone(file)) {
    sayNone(path, file);
  } else {
    toast.add({
      title: "No test at the cursor",
      description: "Put the cursor in a test, or run the tests in the file.",
    });
  }
}

async function runTestsIn(runs: TestRuns, path: string, cover: boolean): Promise<void> {
  const file = await runs.list(path);

  // WARNING: with no test to name, a runner that runs more than a file runs its whole package.
  if (hasNone(file)) sayNone(path, file);
  else await runs.start({ path, cover });
}

function hasNone(file: TestFile | undefined): boolean {
  return file === undefined || (file.tests.length === 0 && file.answer.state !== "partial");
}

function sayNone(path: string, file: TestFile | undefined): void {
  const reason = unavailableReason(file?.answer);

  toast.add({
    title: `No tests to run in ${baseName(path)}`,
    ...(reason === undefined ? {} : { description: reason }),
  });
}

async function sendFailure(
  {
    connection,
    runs,
    chat,
  }: { readonly connection: Pick<Connection, "call">; readonly runs: TestRuns } & Pick<
    WindowTestsInput,
    "chat"
  >,
  failure: TestsFailure,
): Promise<void> {
  const { open, shows } = chat.dock;

  if (!open) chat.show();
  if (shows.kind !== "chat") throw new Error(NO_CHAT);
  await connection.call("chats.send", {
    chat: shows.chat,
    id: `entry_${crypto.randomUUID()}`,
    text: runs.message(failure),
  });
  runs.sent(failure);
}
