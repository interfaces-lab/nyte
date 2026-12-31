import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";
import { Sidebar } from "./sidebar.tsx";

const LONG = "Sidebar usage and design review for the narrow window";
const AT = new Date(Date.now() - 2 * 86_400_000).toISOString();

const chat = (id: IdChat, extra: Partial<ChatsRow> = {}): ChatsRow => ({
  id,
  title: LONG,
  created_at: AT,
  updated_at: AT,
  sequence: "1",
  ...extra,
});

const ignore = (): void => undefined;

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

function overlap(row: HTMLElement): number {
  row.querySelector<HTMLElement>('[data-slot="row-primary"]')?.focus();
  const actions = row.querySelector('[data-nyte-session-row-actions=""]');
  const start = actions?.getBoundingClientRect().left ?? Number.NaN;
  const ends = [
    ...row.querySelectorAll('[data-slot="row-primary"] > :not([data-slot="row-meta"])'),
  ].map((part) => part.getBoundingClientRect().right);

  return Math.max(...ends) - start;
}

/** Each row's text against its revealed actions: how far the text runs under them, in px. */
export async function run(): Promise<string> {
  const host = document.createElement("div");
  host.style.cssText = "width:250px;height:600px;display:flex;";
  document.body.append(host);
  const root = createRoot(host);

  root.render(
    <TooltipProvider>
      <Sidebar
        chats={[
          chat("c_plain"),
          chat("c_failed", { status: "failed", error: "Rate limit reached. Try again shortly." }),
        ]}
        drafts={[{ id: "d_long", title: LONG, updatedAt: Date.now() - 3_600_000 }]}
        mac
        onNewChat={ignore}
        onOpenSearch={ignore}
        onOpenFolder={ignore}
        onSelectChat={ignore}
        onSelectDraft={ignore}
        onDeleteDraft={ignore}
        onPinChat={ignore}
        onArchiveChat={ignore}
        onDeleteChat={ignore}
        onRenameChat={ignore}
      />
    </TooltipProvider>,
  );
  while (document.querySelector('[data-chat-id="c_failed"]') === null) await nextFrame();
  await nextFrame();

  const rows = [...document.querySelectorAll<HTMLElement>("[data-chat-id], [data-draft-id]")];
  const result: Record<string, number> = {};
  for (const row of rows) {
    result[row.dataset.chatId ?? row.dataset.draftId ?? ""] = overlap(row);
    await nextFrame();
  }

  root.unmount();
  host.remove();

  return JSON.stringify(result);
}
