import { ContextMenuItem, ContextMenuSeparator } from "@nyte-ai/ui/context-menu";
import { toast } from "@nyte-ai/ui/toast";
import type { ReactElement } from "react";
import { getShellBridge, revealLabel } from "../lib/shell-bridge.ts";
import { mentionFileAt } from "../lib/use-folder-files.ts";
import { addToChat, NO_CHAT } from "../shared/add-to-chat.ts";
import { joinAbsolutePath } from "./explorer-actions.tsx";
import { baseName } from "./format.ts";
import { tabKey } from "./split-layout.ts";
import type { Tab } from "./split-layout.ts";

function copy(text: string): void {
  void navigator.clipboard
    .writeText(text)
    .catch(() => toast.add({ type: "error", title: "Couldn’t copy the path" }));
}

export function TabMenuItems({
  folder,
  tab,
  others,
  after,
  onClose,
}: {
  readonly folder: string;
  readonly tab: Tab;
  readonly others: readonly string[];
  readonly after: readonly string[];
  readonly onClose: (keys: readonly string[]) => void;
}): ReactElement {
  const key = tabKey(tab);

  return (
    <>
      <ContextMenuItem icon="x" meta="⌘W" onClick={() => onClose([key])}>
        Close Tab
      </ContextMenuItem>
      <ContextMenuItem disabled={others.length === 0} onClick={() => onClose(others)}>
        Close Others
      </ContextMenuItem>
      <ContextMenuItem disabled={after.length === 0} onClick={() => onClose(after)}>
        Close to the Right
      </ContextMenuItem>
      <ContextMenuItem onClick={() => onClose([key, ...others])}>Close All</ContextMenuItem>
      {tab.kind !== "terminal" && (
        <FileItems path={tab.path} full={joinAbsolutePath(folder, tab.path)} />
      )}
    </>
  );
}

function FileItems({ path, full }: { readonly path: string; readonly full: string }): ReactElement {
  const bridge = getShellBridge();

  return (
    <>
      <ContextMenuSeparator />
      <ContextMenuItem
        icon="bubble"
        onClick={() => {
          if (addToChat({ reference: { kind: "file", file: mentionFileAt(full, "file") } })) return;
          toast.add({
            type: "error",
            title: `Couldn’t add ${baseName(path)} to the chat`,
            description: NO_CHAT,
          });
        }}
      >
        Add File to Chat
      </ContextMenuItem>
      <ContextMenuItem icon="copy" onClick={() => copy(full)}>
        Copy Path
      </ContextMenuItem>
      {!path.startsWith("/") && (
        <ContextMenuItem onClick={() => copy(path)}>Copy Relative Path</ContextMenuItem>
      )}
      {bridge.platform !== "web" && (
        <ContextMenuItem icon="folder-open" onClick={() => void bridge.revealInFolder(full)}>
          {revealLabel(bridge.platform)}
        </ContextMenuItem>
      )}
    </>
  );
}
