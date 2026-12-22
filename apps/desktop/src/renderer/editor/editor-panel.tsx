import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import { Button } from "@nyte-ai/ui/button";
import { preloadHighlighter } from "@nyte-ai/ui/diffs";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { PIERRE_EDITOR_HIGHLIGHTER_OPTIONS } from "@nyte-ai/ui/worker-pool";
import { useGitFeed } from "@nyte-ai/sdk/react";
import { browserBridge } from "../browser/browser-bridge.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { openPreview } from "../browser/browser-kind.ts";
import { EDITOR } from "../workbench/base-kinds.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { absolutePath } from "../workbench/paths.ts";
import { useTreeStatusTheme } from "../workbench/tree-theme.ts";
import type { SelectedWorkspace } from "../workbench/workbench-workspace.tsx";
import { DiscardChanges } from "./discard-changes.tsx";
import { EditorEmptyState } from "./editor-empty-state.tsx";
import { EditorSidebar, SidebarToggles, useSidebarTab } from "./editor-sidebar.tsx";
import { EditorTabs } from "./editor-tabs.tsx";
import { useOpenDocument } from "./open-documents.ts";
import { useExplorerVisibility } from "./explorer-visibility.ts";
import { useFileClosing } from "./file-closing.tsx";
import type { FileEditorHandle } from "./file-editor.tsx";
import { FileOptionsMenu } from "./file-options-menu.tsx";
import { FilePalette } from "./file-palette.tsx";
import { fileActions, useFileTabs } from "./file-store.ts";
import type { FileTab } from "./file-store.ts";
import { FileBreadcrumbs } from "./file-breadcrumbs.tsx";
import { FileTabPanel } from "./file-tab-panel.tsx";
import type { ExplorerHandle } from "./files-explorer.tsx";
import { useFolderListing } from "./folder-listing.ts";
import { opensAsMarkdown } from "../editing/markdown-parse.ts";
import { useRememberActiveFile } from "./remember-active-file.ts";
import { worktreeFiles } from "./worktree-files.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { openCode } from "./open-code.tsx";
import { PaneAction } from "../chrome/pane-chrome.tsx";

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
  empty: {
    padding: space.s5,
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
  },
});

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

  useMountEffect(() => {
    void preloadHighlighter({
      preferredHighlighter: PIERRE_EDITOR_HIGHLIGHTER_OPTIONS.preferredHighlighter,
      themes: [
        PIERRE_EDITOR_HIGHLIGHTER_OPTIONS.theme.light,
        PIERRE_EDITOR_HIGHLIGHTER_OPTIONS.theme.dark,
      ],
      langs: [],
    }).catch(() => undefined);
  });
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

  const searchRef = useRef<HTMLDivElement>(null);
  const explorer = useRef<ExplorerHandle>(null);

  const sidebar = useSidebarTab({
    revealRevision: tabs.revealRevision,
    searchRef,
    showSidebar,
  });

  const [palette, setPalette] = useState<string>();
  const activeDocument = useOpenDocument(viewKey, activeFile?.path);
  const editors = useRef(new Map<string, FileEditorHandle>());

  const { panelRef, closeFile, confirmation } = useFileClosing({
    viewKey,
    pendingFile: tabs.pendingClose,
    editors,
  });

  useRememberActiveFile({ viewKey, activeFile, tabs: tabs.tabs, shown });
  const [discardPath, setDiscardPath] = useState<string>();
  const menuRef = useRef<HTMLButtonElement>(null);
  const [copyError, setCopyError] = useState<string>();

  const copyPath = (value: string): void => {
    void navigator.clipboard
      .writeText(value)
      .then(() => setCopyError(undefined))
      .catch((cause: unknown) => setCopyError(errorMessage(cause)));
  };

  const openFromFolder = (path: string): void =>
    fileActions.open(viewKey, { path: absolutePath(path, workspace.path), preview: true });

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

  const path = (
    <FileBreadcrumbs
      path={activeFile?.displayPath}
      external={activeFile?.external === true}
      paths={files.paths ?? []}
      onOpen={openFromFolder}
    />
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

  const preview = async (file: FileTab): Promise<void> => {
    if (file.dirty && (await editors.current.get(file.id)?.save()) !== true) return;
    openPreview(viewKey, file.path);
  };

  const actions = (
    <>
      {browserBridge() !== undefined &&
        activeFile?.external === false &&
        /\.html?$/iu.test(activeFile.path) && (
          <PaneAction
            label="Open in Browser"
            icon="globe"
            onClick={() => void preview(activeFile)}
          />
        )}
      {window.nyteCode !== undefined && (
        <PaneAction
          label="Open in Nyte Code"
          icon="code-brackets"
          disabled={activeFile?.external === true}
          onClick={() => void openCode(viewKey)}
        />
      )}
      <FileOptionsMenu
        activeFile={activeFile}
        editors={editors}
        menuRef={menuRef}
        onCopyPath={copyPath}
        onDiscard={setDiscardPath}
      />
      <SidebarToggles explorerShown={explorerShown} sidebar={sidebar} onToggle={toggleSidebar} />
    </>
  );

  return (
    <section
      ref={panelRef}
      data-editor-panel
      aria-label={EDITOR.label}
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

        const key = event.key.toLowerCase();

        if (command && event.shiftKey && key === "f") {
          event.preventDefault();
          sidebar.show("search");

          return;
        }

        const query =
          command && !event.shiftKey && key === "p"
            ? ""
            : command && event.shiftKey && key === "o"
              ? "@"
              : event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && key === "g"
                ? ":"
                : undefined;

        if (query !== undefined) {
          event.preventDefault();
          setPalette(query);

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
              path={path}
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
                files={files.files}
                loading={files.loading && files.error === null}
                changes={changes}
                explorerVisible={explorerShown && sidebar.tab === "explorer"}
                onOpen={openFromFolder}
                onShowExplorer={() => sidebar.show("explorer")}
                onSearch={() => sidebar.show("search")}
                searchKeys={mac ? ["⇧", "⌘", "F"] : ["Shift", "Ctrl", "F"]}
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
                onGoToLine={() => setPalette(":")}
              />
            ))}
          </div>
        </div>
        {explorerShown && (
          <EditorSidebar
            connection={connection}
            viewKey={viewKey}
            workspace={workspace}
            files={files}
            changes={changes}
            outline={{ file: activeFile, document: activeDocument }}
            sidebar={sidebar}
            searchRef={searchRef}
            explorer={explorer}
            shown={shown}
            onCopyPath={copyPath}
          />
        )}
      </div>
      <FilePalette
        viewKey={viewKey}
        query={palette}
        files={files}
        recent={tabs.recent}
        activeFile={activeFile}
        document={activeDocument}
        onQueryChange={(query) => {
          setPalette(query);

          if (query === undefined) requestAnimationFrame(() => fileActions.focusActive(viewKey));
        }}
      />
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
