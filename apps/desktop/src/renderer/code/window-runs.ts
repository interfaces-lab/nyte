import type { Connection } from "@nyte-ai/sdk/connect";
import type { DockMemory } from "./chat-dock-state.ts";
import type { DocumentHandle } from "./document-handle.ts";
import type { CodeProviders } from "./test-view.tsx";
import { useWindowDebug } from "./window-debug.ts";
import { useWindowTests } from "./window-tests.ts";
import type { WorkspaceFeed } from "./workspace-feed.ts";
import { useState } from "react";
import type { ComponentProps } from "react";

/** What a window runs for its owner: tests, and programs under the debugger. */
export function useWindowRuns(input: {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string | null;
  readonly cursorSlot: string | undefined;
  readonly document: () => DocumentHandle | undefined;
  readonly chat: { readonly dock: Pick<DockMemory, "open" | "shows">; readonly show: () => void };
  readonly feed: Pick<WorkspaceFeed, "subscribe">;
  readonly onStop: (path: string, line: number) => void;
}) {
  const { document, feed, onStop, ...shared } = input;
  const [docked, setDocked] = useState<"problems" | "tests" | "debug" | null>(null);
  const tests = useWindowTests({
    ...shared,
    feed,
    onToggle: () => setDocked((panel) => (panel === "tests" ? null : "tests")),
    onShow: () => setDocked(() => "tests"),
  });
  const debug = useWindowDebug({
    ...shared,
    runs: tests.runs,
    document,
    onToggle: () => setDocked((panel) => (panel === "debug" ? null : "debug")),
    onShow: () => setDocked(() => "debug"),
    onStop,
  });

  return {
    docked,
    setDocked,
    actions: { ...tests.actions, ...debug.actions },
    commands: { tests: tests.commands, debug: debug.commands },
    provided: {
      runs: tests.runs,
      send: tests.send,
      debug: debug.debug,
      sendStop: debug.send,
    } satisfies Omit<ComponentProps<typeof CodeProviders>, "children" | "problems">,
  };
}
