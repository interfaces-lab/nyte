import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceFile } from "@nyte-ai/sdk/server";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import "../theme/tokens.stylex.ts";
import { createRoot } from "react-dom/client";
import { listenerSet } from "../lib/listener-set.ts";
import { ensureHighlighterPreloaded } from "./app-commands.ts";
import { DiffDocumentView } from "./diff-document.tsx";
import { deviceSettings } from "./settings/device.ts";
import type { WorkspaceFeed } from "./workspace-feed.ts";

const LINES = 20_000;

const PATH = "big.ts";

function patch(edited: string): string {
  const lines = Array.from({ length: LINES }, (_, index) =>
    index === 10_020 ? `+${edited}` : `+const line${String(index)} = ${String(index)};`,
  );

  return `diff --git a/${PATH} b/${PATH}\nnew file mode 100644\nindex 0000000..1111111\n--- /dev/null\n+++ b/${PATH}\n@@ -0,0 +1,${String(LINES)} @@\n${lines.join("\n")}\n`;
}

const frames = async (count: number): Promise<void> => {
  for (let index = 0; index < count; index += 1) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
};

async function until(done: () => boolean): Promise<boolean> {
  for (let index = 0; index < 300; index += 1) {
    if (done()) return true;
    await frames(1);
  }

  return false;
}

function drawn(): HTMLElement[] {
  return [...document.querySelectorAll("diffs-container")].flatMap((container) => [
    ...(container.shadowRoot?.querySelectorAll<HTMLElement>("[data-content] [data-line]") ?? []),
  ]);
}

const shows = (words: string): boolean =>
  drawn().some((line) => line.textContent.includes(words)) ||
  document.body.textContent.includes(words);

function scroller(): HTMLElement | undefined {
  let node = document.querySelector("diffs-container")?.parentElement ?? null;

  while (node !== null && node.scrollHeight <= node.clientHeight + 1) node = node.parentElement;

  return node ?? undefined;
}

export async function run(): Promise<string> {
  applyDisplayMode("light");
  ensureHighlighterPreloaded();
  const compared: unknown[] = [];
  let edited = "before the edit";
  let gone = false;

  const connection = {
    call: async (_method: string, params: { readonly old: string }) => {
      compared.push(params.old);

      return {
        patches: gone
          ? []
          : [
              {
                id: edited,
                path: PATH,
                status: "added",
                added: LINES,
                removed: 0,
                patch: patch(edited),
              },
            ],
      };
    },
  };

  const listeners = listenerSet();
  const file = (id: string): WorkspaceFile => ({ id, path: PATH, status: "untracked" });

  const reading = (changes: readonly WorkspaceFile[]): ReturnType<WorkspaceFeed["get"]> => ({
    listed: true,
    loading: false,
    empty: false,
    truncated: false,
    files: [PATH],
    repository: { root: "/r", branch: "main" },
    changes,
    git: {
      read: true,
      cursor: "1",
      failure: null,
      outside: [],
      unlisted: 0,
      unlistedStaged: 0,
      unpublished: false,
    },
    failure: null,
  });

  let snapshot = reading([file("1")]);

  const change = (changes: readonly WorkspaceFile[]): void => {
    snapshot = reading(changes);
    listeners.notify();
  };

  const host = document.createElement("div");
  host.style.cssText = "display:flex;width:800px;height:600px;";
  document.body.append(host);
  const root = createRoot(host);

  root.render(
    <DiffDocumentView
      // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the one read this diff makes.
      connection={connection as unknown as Connection}
      feed={{ subscribe: listeners.subscribe, get: () => snapshot }}
      folder="/r"
      path={PATH}
      diffStyle="unified"
      settings={deviceSettings}
      onOpenFile={() => undefined}
    />,
  );

  try {
    await until(() => shows("line0 = 0"));
    const count = drawn().length;
    const port = scroller();

    if (port === undefined) throw new Error("the diff doesn't scroll");
    port.scrollTop = port.scrollHeight / 2;
    const showsLineThere = await until(() => shows("before the edit"));
    const at = port.scrollTop;

    edited = "after the edit";
    change([file("2")]);
    const showsTheEdit = await until(() => shows("after the edit"));
    const keepsItsPlace = Math.abs((scroller()?.scrollTop ?? 0) - at) < 2;

    gone = true;
    change([]);
    const saysItIsUnchanged = await until(() => shows(`No uncommitted changes in ${PATH}.`));

    return JSON.stringify({
      comparedWith: compared[0],
      drawnAtOnce: count > 0 && count < 1000,
      showsLineThere,
      keepsItsPlace,
      showsTheEdit,
      saysItIsUnchanged,
    });
  } finally {
    root.unmount();
    host.remove();
  }
}
