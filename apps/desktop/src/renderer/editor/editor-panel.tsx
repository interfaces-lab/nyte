import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import { Button } from "@nyte-ai/ui/button";
import { PanelToggleIcon } from "@nyte-ai/ui/icon";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { useGitFeed } from "../feeds/use-feed.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { WORKBENCH_KINDS } from "../workbench/model.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { SidePanel } from "../workbench/side-panel.tsx";
import { useTreeStatusTheme } from "../workbench/tree-theme.ts";
import type { SelectedWorkspace } from "../workbench/workbench-workspace.tsx";
import { DiscardChanges } from "./discard-changes.tsx";
import { EditorEmptyState } from "./editor-empty-state.tsx";
import { EditorTabs } from "./editor-tabs.tsx";
import { useExplorerVisibility } from "./explorer-visibility.ts";
import { useFileClosing } from "./file-closing.tsx";
import type { FileEditorHandle } from "./file-editor.tsx";
import { FileOptionsMenu } from "./file-options-menu.tsx";
import { fileActions, useFileTabs } from "./file-store.ts";
import { FileTabPanel } from "./file-tab-panel.tsx";
import { FilesExplorer } from "./files-explorer.tsx";
import { useFolderListing } from "./folder-listing.ts";
import { opensAsMarkdown } from "./markdown-parse.ts";
import { useRememberActiveFile } from "./remember-active-file.ts";
import { worktreeFiles } from "./worktree-files.ts";

const styles = create({
  panel: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  dirty: {
    flexShrink: 0,
    color: role.contentSecondary,
    fontSize: type.fontXs,
    lineHeight: type.leadingXs,
  },
  body: { display: "flex", flex: 1, minWidth: 0, minHeight: 0 },
  editorArea: { display: "flex", flexDirection: "column", flex: 1, minWidth: 0, minHeight: 0 },
  tabs: { display: "flex", flexShrink: 0, minWidth: 0 },
  editors: { position: "relative", display: "flex", flex: 1, minWidth: 0, minHeight: 0 },
  explorer: { display: "flex", flexDirection: "column", flex: 1, minWidth: 0, minHeight: 0 },
  empty: {
    padding: space.s5,
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
  },
});

/**
 * The workbench's Editor tab, the old `EditorPanel` where the editor is a side panel: the open
 * files' tabs, the shown file's editor, and the folder's explorer beside them.
 */
export function EditorPanel({
  connection,
  viewKey,
  workspace,
  visible,
  sidebarVisible,
  onToggleSidebar,
}: {
  readonly connection: Connection;
  readonly viewKey: WorkbenchViewKey;
  readonly workspace: SelectedWorkspace;
  readonly visible: boolean;
  readonly sidebarVisible: boolean;
  readonly onToggleSidebar: () => void;
}): ReactElement {
  const treeStatusTheme = useTreeStatusTheme();
  const mac = getShellBridge().platform === "darwin";
  const shown = visible;
  const tabs = useFileTabs(viewKey);
  const activeFile = tabs.active;
  const files = useFolderListing(connection, workspace.path);
  const git = useGitFeed(connection, workspace.path);
  const changes = git.status === "ready" ? worktreeFiles(git.data, workspace.path) : [];

  const { bodyRef, explorerShown, showSidebar, toggleSidebar } = useExplorerVisibility({
    shown,
    revealRevision: tabs.revealRevision,
    sidebarVisible,
    onToggleSidebar,
  });

  const { panelRef, closeFile, confirmation } = useFileClosing({
    viewKey,
    pendingFile: tabs.pendingClose,
  });

  useRememberActiveFile({ viewKey, activeFile, tabs: tabs.tabs, shown });
  const editors = useRef(new Map<string, FileEditorHandle>());
  const [discardPath, setDiscardPath] = useState<string>();
  const menuRef = useRef<HTMLButtonElement>(null);
  const [copyError, setCopyError] = useState<string>();

  const copyPath = (value: string): void => {
    void navigator.clipboard
      .writeText(value)
      .then(() => setCopyError(undefined))
      .catch((cause: unknown) =>
        setCopyError(cause instanceof Error ? cause.message : String(cause)),
      );
  };

  const navigation = (
    <>
      <Button
        size="sm"
        iconOnly
        icon="arrow-left"
        aria-label="Go back"
        disabled={!tabs.canGoBack}
        onClick={() => fileActions.back(viewKey)}
      />
      <Button
        size="sm"
        iconOnly
        icon="arrow-right"
        aria-label="Go forward"
        disabled={!tabs.canGoForward}
        onClick={() => fileActions.forward(viewKey)}
      />
    </>
  );

  const fileView = (
    <>
      {activeFile?.dirty === true && (
        <span aria-label="Unsaved changes" {...props(styles.dirty)}>
          ●
        </span>
      )}
      {activeFile !== undefined && opensAsMarkdown(activeFile.path) && (
        <Tooltip>
          <TooltipTrigger
            render={
              <ToggleGroup
                aria-label="Markdown View"
                aria-keyshortcuts={mac ? "Meta+Shift+V" : "Control+Shift+V"}
                value={[activeFile.showSource ? "source" : "document"]}
                onValueChange={(value) => {
                  if (value.length > 0) {
                    fileActions.setShowSource(viewKey, activeFile.path, value[0] === "source");
                  }
                }}
              >
                <Toggle value="document" size="2xs">
                  Document
                </Toggle>
                <Toggle value="source" size="2xs">
                  Source
                </Toggle>
              </ToggleGroup>
            }
          />
          <TooltipContent shortcut={mac ? ["⇧", "⌘", "V"] : ["Shift", "Ctrl", "V"]}>
            {activeFile.showSource ? "View Document" : "View Source"}
          </TooltipContent>
        </Tooltip>
      )}
    </>
  );

  const actions = (
    <>
      <FileOptionsMenu
        activeFile={activeFile}
        editors={editors}
        menuRef={menuRef}
        onCopyPath={copyPath}
        onDiscard={setDiscardPath}
      />
      <Toggle
        size="sm"
        iconOnly
        indicator="glyph"
        aria-label={`${WORKBENCH_KINDS.editor.label} Sidebar`}
        pressed={explorerShown}
        onPressedChange={toggleSidebar}
      >
        <PanelToggleIcon side="right" visible={explorerShown} />
      </Toggle>
    </>
  );

  return (
    <section
      ref={panelRef}
      data-editor-panel
      aria-label={WORKBENCH_KINDS.editor.label}
      {...props(styles.panel, treeStatusTheme)}
      onMouseUp={(event) => {
        if (!shown || (event.button !== 3 && event.button !== 4)) return;
        event.preventDefault();

        if (event.button === 3) fileActions.back(viewKey);
        else fileActions.forward(viewKey);
      }}
      onKeyDownCapture={(event) => {
        if (!shown || event.defaultPrevented || event.nativeEvent.isComposing) return;

        const command =
          !event.altKey &&
          (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey);

        if (
          command &&
          event.shiftKey &&
          event.key.toLowerCase() === "v" &&
          activeFile !== undefined &&
          opensAsMarkdown(activeFile.path)
        ) {
          event.preventDefault();
          fileActions.toggleSource(viewKey, activeFile.path);

          return;
        }

        const primary = command && !event.shiftKey;

        if (!primary) return;

        if (event.key.toLowerCase() === "s") {
          event.preventDefault();

          if (activeFile !== undefined) void editors.current.get(activeFile.id)?.save();
        }

        if (mac && (event.key === "[" || event.key === "]")) {
          event.preventDefault();

          if (event.key === "[") fileActions.back(viewKey);
          else fileActions.forward(viewKey);
        }
      }}
    >
      <div ref={bodyRef} {...props(styles.body)}>
        <div {...props(styles.editorArea)}>
          <div {...props(styles.tabs)}>
            <EditorTabs
              viewKey={viewKey}
              tabs={tabs.tabs}
              active={activeFile}
              onClose={closeFile}
              leading={navigation}
              view={fileView}
              actions={actions}
            />
          </div>
          {copyError !== undefined && (
            <div role="alert" {...props(styles.empty)}>
              Could not copy path. {copyError}
            </div>
          )}
          <div data-editor-groups {...props(styles.editors)}>
            {activeFile === undefined && (
              <EditorEmptyState
                files={files.data}
                changes={changes}
                explorerVisible={explorerShown}
                onOpen={(file) => fileActions.open(viewKey, { path: file.path, preview: true })}
                onShowExplorer={showSidebar}
              />
            )}
            {tabs.tabs.map((file) => (
              <FileTabPanel
                key={file.id}
                connection={connection}
                viewKey={viewKey}
                file={file}
                activeId={activeFile?.id}
                editors={editors}
                shown={shown}
              />
            ))}
          </div>
        </div>
        {explorerShown && (
          <SidePanel side="end">
            <aside aria-label="Explorer" {...props(styles.explorer)}>
              <FilesExplorer
                viewKey={viewKey}
                workspace={workspace}
                files={files}
                changes={changes}
              />
            </aside>
          </SidePanel>
        )}
      </div>
      {confirmation}
      <DiscardChanges
        discardPath={discardPath}
        onClose={() => setDiscardPath(undefined)}
        menuRef={menuRef}
        tabs={tabs.tabs}
        editors={editors}
      />
    </section>
  );
}
