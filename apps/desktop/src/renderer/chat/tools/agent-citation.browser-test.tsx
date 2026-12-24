import type { ChatsRow } from "@nyte-ai/sdk/server";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../../theme/tokens.stylex.ts";
import { Prose } from "../../shared/prose.tsx";
import { TranscriptScopeProvider } from "../transcript-context.ts";
import { AgentsScope } from "./agent-citation.tsx";

const MESSAGE =
  "I split the work: [Step groups](agent:chat_steps) finished, [Composer queue](agent:chat_queue) is still going, and [chat_gone](agent:chat_gone) is one I can't see.";

const agent = (id: string, title: string, status?: ChatsRow["status"]): ChatsRow => ({
  id,
  title,
  parent: "chat_parent",
  folder: "/work/nyte",
  created_at: "2026-12-11T10:00:00Z",
  updated_at: "2026-12-11T10:05:00Z",
  sequence: "2",
  ...(status === undefined ? {} : { status }),
});

const painted = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => setTimeout(resolve, 0));
  });

export async function run(): Promise<string> {
  applyDisplayMode("light");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const opened: unknown[] = [];
  const queue = agent("chat_queue", "Composer queue", "running");

  try {
    flushSync(() =>
      root.render(
        <TooltipProvider>
          <TranscriptScopeProvider
            value={{ chatId: "chat_parent", readEntry: () => new Promise(() => {}) }}
          >
            <AgentsScope
              value={{
                family: { rows: [agent("chat_steps", "Step groups"), queue], listed: true },
                blocked: new Set(),
                workflows: [],
                open: (child, parent, row) => opened.push([child, parent, row?.title]),
                models: undefined,
              }}
            >
              <Prose markdown={MESSAGE} />
            </AgentsScope>
          </TranscriptScopeProvider>
        </TooltipProvider>,
      ),
    );
    await painted();

    const links = [...host.querySelectorAll<HTMLElement>('a[data-citation="agent"]')];
    const chips = links.map(
      (link) =>
        `${link.textContent} ${link.querySelector('[role="img"]')?.getAttribute("aria-label") ?? "agent"}`,
    );

    links[1]?.click();
    links[2]?.click();
    await painted();

    return JSON.stringify({ chips, opened, hash: window.location.hash });
  } finally {
    root.unmount();
    host.remove();
  }
}
