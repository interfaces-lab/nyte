import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";
import { Sidebar } from "./sidebar.tsx";
import { preferences } from "./sidebar-view.ts";

const FOLDER = "/dev/nyte";

const chat = (id: IdChat, hour: number): ChatsRow => ({
  id,
  title: id,
  folder: FOLDER,
  project: FOLDER,
  created_at: `2026-12-11T0${String(hour)}:00:00.000Z`,
  updated_at: `2026-12-11T0${String(hour)}:00:00.000Z`,
  sequence: "1",
});

const CHATS = [chat("chat_first", 3), chat("chat_open", 2), chat("chat_last", 1)];

const ignore = (): void => undefined;

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

function row(id: string): Element {
  const found = document.querySelector(`[data-chat-id="${id}"]`);

  if (found === null) throw new Error(`No row for ${id}`);

  return found;
}

const shown = (): readonly (string | undefined)[] =>
  [...document.querySelectorAll<HTMLElement>("[data-chat-id]")]
    .filter((found) => found.checkVisibility())
    .map((found) => found.dataset.chatId);

async function toggle() {
  const open = row("chat_open");
  const tops = [open.getBoundingClientRect().top];
  let whole = true;

  document
    .querySelector('[title="/dev/nyte"]')
    ?.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 9, clientY: 9 }),
    );
  let item: HTMLElement | undefined;
  while (item === undefined) {
    await nextFrame();
    item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((each) =>
      /^(Collapse|Expand) Folder$/u.test(each.textContent),
    );
  }
  item.click();

  for (let rest = 0; rest < 5; rest = document.getAnimations().length === 0 ? rest + 1 : 0) {
    await nextFrame();
    tops.push(open.getBoundingClientRect().top);
    whole &&=
      open.isConnected &&
      open.parentElement?.clientHeight === open.parentElement?.scrollHeight &&
      !document.body.textContent.includes("No chats yet");
  }

  return { tops, whole, shown: shown() };
}

async function foldAndUnfold(chats: readonly ChatsRow[]) {
  const host = document.createElement("div");
  host.style.cssText = "width:240px;height:600px;display:flex;";
  document.body.append(host);
  const root = createRoot(host);

  try {
    root.render(
      <TooltipProvider>
        <Sidebar
          chats={chats}
          selectedChatId="chat_open"
          workspaces={[
            {
              id: "ws_nyte",
              path: FOLDER,
              name: "nyte",
              exists: true,
              git: true,
              trusted: true,
              chats: chats.length,
            },
          ]}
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
    for (let rest = 0; rest < 5;) {
      await nextFrame();
      const ready = document.querySelector('[data-chat-id="chat_open"]') !== null;
      rest = ready && document.getAnimations().length === 0 ? rest + 1 : 0;
    }

    return { fold: await toggle(), unfold: await toggle() };
  } finally {
    root.unmount();
    host.remove();
    preferences.sidebarFolded.set([]);
  }
}

export async function run(): Promise<string> {
  return JSON.stringify({
    alone: await foldAndUnfold(CHATS.filter(({ id }) => id === "chat_open")),
    among: await foldAndUnfold(CHATS),
  });
}
