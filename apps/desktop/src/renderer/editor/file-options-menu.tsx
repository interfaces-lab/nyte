import { Button } from "@nyte-ai/ui/button";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuSwitchItem,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { create } from "@stylexjs/stylex";
import type { ReactElement, RefObject } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { editorSettings, useEditorSetting } from "./editor-settings.ts";
import type { FileEditorHandle } from "./file-editor.tsx";
import type { FileTab } from "./file-store.ts";

const styles = create({
  menu: {
    minWidth: "min(220px, var(--available-width))",
    maxWidth: "min(420px, var(--available-width))",
  },
});

function revealLabel(platform: string): string {
  if (platform === "darwin") return "Reveal in Finder";

  return platform === "win32" ? "Reveal in File Explorer" : "Open Containing Folder";
}

/** The active file's options menu: save, copy and reveal its path, Git blame, and discard. */
export function FileOptionsMenu({
  activeFile,
  editors,
  menuRef,
  onCopyPath,
  onDiscard,
}: {
  readonly activeFile: FileTab | undefined;
  readonly editors: RefObject<Map<string, FileEditorHandle>>;
  readonly menuRef: RefObject<HTMLButtonElement | null>;
  readonly onCopyPath: (path: string) => void;
  readonly onDiscard: (path: string | undefined) => void;
}): ReactElement {
  const unsaved = activeFile?.dirty === true;
  const bridge = getShellBridge();
  const gitBlame = useEditorSetting(editorSettings.gitBlame);

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="sm"
            iconOnly
            ref={menuRef}
            icon="more-horizontal"
            aria-label="File options"
          />
        }
      />
      <MenuContent align="end" xstyle={styles.menu}>
        <MenuItem
          layout="plain"
          meta={bridge.platform === "darwin" ? "⌘S" : "Ctrl+S"}
          disabled={!unsaved}
          onClick={() => {
            if (activeFile !== undefined) void editors.current.get(activeFile.id)?.save();
          }}
        >
          Save File
        </MenuItem>
        <MenuSeparator inset />
        <MenuItem
          layout="plain"
          disabled={activeFile === undefined}
          onClick={() => {
            if (activeFile !== undefined) onCopyPath(activeFile.path);
          }}
        >
          Copy Path
        </MenuItem>
        <MenuItem
          layout="plain"
          disabled={activeFile === undefined || activeFile.external}
          onClick={() => {
            if (activeFile !== undefined) onCopyPath(activeFile.displayPath);
          }}
        >
          Copy Relative Path
        </MenuItem>
        {bridge.platform !== "web" && (
          <MenuItem
            layout="plain"
            disabled={activeFile === undefined}
            onClick={() => {
              if (activeFile !== undefined) void bridge.revealInFolder(activeFile.path);
            }}
          >
            {revealLabel(bridge.platform)}
          </MenuItem>
        )}
        <MenuSeparator inset />
        <MenuSwitchItem
          layout="plain"
          checked={gitBlame}
          onCheckedChange={editorSettings.gitBlame.set}
        >
          Git Blame
        </MenuSwitchItem>
        <MenuSeparator inset />
        <MenuItem
          layout="plain"
          variant={unsaved ? "danger" : "default"}
          disabled={!unsaved}
          onClick={() => onDiscard(activeFile?.path)}
        >
          Discard Changes…
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
