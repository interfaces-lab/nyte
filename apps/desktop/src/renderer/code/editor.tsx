import type { Connection } from "@nyte-ai/sdk/connect";
import { Badge } from "@nyte-ai/ui/badge";
import { Button } from "@nyte-ai/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@nyte-ai/ui/context-menu";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Icon, PanelToggleIcon, SplitPreviewIcon } from "@nyte-ai/ui/icon";
import { Menu, MenuContent, MenuSwitchItem, MenuTrigger } from "@nyte-ai/ui/menu";
import { control, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { appearance, role } from "@nyte-ai/ui/styles/vars.stylex";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { Tabs } from "@nyte-ai/ui/tabs";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";
import { use, useEffectEvent, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { PointerEvent as ReactPointerEvent, ReactElement, ReactNode } from "react";
import { editorTabStyles } from "../editing/editor-tabs.stylex.ts";
import { opensAsMarkdown } from "../editing/markdown-parse.ts";
import { usePane, usePaneActions, usePaneFocusTarget } from "../layout/pane-layout.tsx";
import {
  PaneAction,
  PaneActionsOverTabs,
  PaneActionsShown,
  PaneBody,
  PaneHeader,
} from "../chrome/pane-chrome.tsx";
import { DocumentNotice } from "../editing/document-notice.tsx";
import type { DocumentState } from "../editing/document-session.ts";
import { usePersisted } from "../lib/persisted.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { keepChosenShown, keepShown } from "../shared/scroll-strip.tsx";
import { Breadcrumbs } from "./breadcrumbs.tsx";
import { cursorStore, documentSlotKey } from "./cursors.ts";
import { DiffDocumentView } from "./diff-document.tsx";
import type { DiffDocumentHandle } from "./diff-document.tsx";
import { DocumentView } from "./document.tsx";
import type { DocumentDiagnostics } from "../language/diagnostics.ts";
import type { DocumentHandle, MarkdownView } from "./document-handle.ts";
import { FindBar } from "./find-bar.tsx";
import { baseName, plural } from "./format.ts";
import { primaryModifier } from "../lib/window-keys.ts";
import { preferences } from "../theme/appearance-store.ts";
import { shell } from "../theme/schema.stylex.ts";
import type { DefinitionTarget } from "../language/lsp.ts";
import type { DeviceSettings } from "./settings/device.ts";
import { activeTab, tabFolder, tabKey, tabTitle } from "./split-layout.ts";
import type { DiffStyle, Pane, Tab } from "./split-layout.ts";
import type { WorkspaceFeed } from "./workspace-feed.ts";
import type { DocumentSymbol } from "../language/symbols.ts";
import { TabBoundary } from "./tab-boundary.tsx";
import { TabMenuItems } from "./tab-menu.tsx";
import { FileDebug } from "./debug-view.tsx";
import { FileTests } from "./test-view.tsx";
import { pruneMapKey } from "./tab-drag.ts";
import type { DropTarget } from "./tab-drag.ts";
import { RunProblemsContext } from "./run-problems.ts";

const CLEAN: DocumentState = {
  dirty: false,
  deleted: false,
  conflict: false,
  disk: "",
};

function TerminalSlot({ host }: { readonly host: HTMLElement }): ReactElement {
  const { focused } = usePane();
  const actions = usePaneActions();
  const takePane = useEffectEvent(() => {
    if (!focused) actions.dispatch("pane.focus");
  });
  const stepPane = useEffectEvent((event: KeyboardEvent) => {
    const step = event.shiftKey ? "pane.focus_previous" : "pane.focus_next";

    if (event.key !== "F6" || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!actions.can(step)) return;
    event.preventDefault();
    event.stopPropagation();
    actions.dispatch(step);
  });

  // WARNING: a terminal is drawn through a portal, so React gives its events to the window and not to this pane.
  useMountEffect(() => {
    const stop = new AbortController();

    host.addEventListener("focusin", () => takePane(), { signal: stop.signal });
    host.addEventListener("keydown", (event) => stepPane(event), {
      capture: true,
      signal: stop.signal,
    });

    return () => stop.abort();
  });
  const [adopt] = useState(() => (slot: HTMLDivElement | null) => {
    if (slot === null) return undefined;
    slot.append(host);

    return () => {
      if (host.parentElement === slot) host.remove();
    };
  });

  return <div ref={adopt} {...props(styles.panel)} />;
}

function EditorTabPanel({
  id,
  labelledBy,
  hidden,
  label,
  onDoubleClick,
  onClose,
  onUnmount,
  children,
}: {
  readonly id: string;
  readonly labelledBy: string;
  readonly hidden: boolean;
  readonly label: string;
  readonly onDoubleClick: () => void;
  readonly onClose: () => void;
  readonly onUnmount: () => void;
  readonly children: ReactNode;
}): ReactElement {
  const handleUnmount = useEffectEvent(onUnmount);

  useMountEffect(() => () => {
    handleUnmount();
  });

  return (
    <div
      id={id}
      role="tabpanel"
      aria-labelledby={labelledBy}
      hidden={hidden}
      onDoubleClick={onDoubleClick}
      {...props(styles.panel)}
    >
      <TabBoundary label={label} onClose={onClose}>
        {children}
      </TabBoundary>
    </div>
  );
}

export function EditorPane({
  connection,
  folder,
  settings,
  pane,
  feed,
  files,
  changedPaths,
  findOpen,
  findReplace,
  dropTarget,
  draggingKey,
  onActivateTab,
  onPinTab,
  onCloseTabs,
  onTabPointerDown,
  onOpenFile,
  onOpenDiff,
  onNavigate,
  onSetDiffStyle,
  onQuickOpen,
  onNewFile,
  onCloseFind,
  onToggleFindReplace,
  onDiagnosticsChange,
  symbols,
  onSymbolsChange,
  onDocumentOpened,
  onDocumentClosed,
  terminalOpen,
  terminalHost,
  onToggleTerminal,
  chat,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly settings: DeviceSettings;
  readonly pane: Pane;
  readonly feed: Pick<WorkspaceFeed, "subscribe" | "get">;
  readonly files: readonly string[];
  readonly changedPaths: ReadonlySet<string>;
  readonly findOpen: boolean;
  readonly findReplace: boolean;
  readonly dropTarget: DropTarget | null;
  readonly draggingKey: string | null;
  readonly onActivateTab: (key: string) => void;
  readonly onPinTab: (key: string) => void;
  readonly onCloseTabs: (keys: readonly string[]) => void;
  readonly onTabPointerDown: (tab: Tab, event: ReactPointerEvent<HTMLElement>) => void;
  readonly onOpenFile: (path: string) => void;
  readonly onOpenDiff: (path: string) => void;
  readonly onNavigate: (target: DefinitionTarget, inSplit: boolean) => void;
  readonly onSetDiffStyle: (key: string, style: DiffStyle) => void;
  readonly onQuickOpen: () => void;
  readonly onNewFile?: (() => void) | undefined;
  readonly onCloseFind: () => void;
  readonly onToggleFindReplace: () => void;
  readonly onDiagnosticsChange: (path: string, diagnostics: DocumentDiagnostics) => void;
  readonly symbols: ReadonlyMap<string, readonly DocumentSymbol[]>;
  readonly onSymbolsChange: (path: string, symbols: readonly DocumentSymbol[]) => void;
  readonly onDocumentOpened?: (path: string, document: DocumentHandle) => void;
  readonly onDocumentClosed?: (path: string) => void;
  readonly terminalOpen: boolean;
  readonly terminalHost: (id: string) => HTMLElement;
  readonly onToggleTerminal: () => void;
  readonly chat?: {
    readonly open: boolean;
    readonly mark?: ReactNode;
    readonly onToggle: () => void;
  };
}): ReactElement {
  const [states, setStates] = useState<ReadonlyMap<string, DocumentState>>(new Map());
  const [problems, setProblems] = useState<ReadonlyMap<string, DocumentDiagnostics["items"]>>(
    new Map(),
  );
  const { during } = use(RunProblemsContext);
  const [reviews, setReviews] = useState<ReadonlyMap<string, number>>(new Map());
  const [views, setViews] = useState<ReadonlyMap<string, MarkdownView>>(new Map());
  const opened = useRef(new Map<string, DocumentHandle>());
  const diffs = useRef(new Map<string, DiffDocumentHandle>());
  const openFileButton = useRef<HTMLButtonElement>(null);
  const escapeUnused = useRef(false);
  const ids = useId();
  const mac = getShellBridge().platform === "darwin";

  const tabId = (key: string): string => `${ids}-tab-${encodeURIComponent(key)}`;
  const panelId = (key: string): string => `${ids}-panel-${encodeURIComponent(key)}`;
  const onCloseTab = (key: string): void => onCloseTabs([key]);
  const { focused, zoomed, topEdge, topStart } = usePane();
  const actions = usePaneActions();
  const Actions =
    usePersisted(preferences.paneHeader) === "hover" ? PaneActionsOverTabs : PaneActionsShown;
  const { tabs, activeKey } = pane.content;
  const active = activeTab(pane);

  usePaneFocusTarget(() => {
    if (active?.kind === "file") opened.current.get(active.path)?.focus();
    else if (active?.kind === "diff") diffs.current.get(tabKey(active))?.focus();
    else if (active?.kind === "terminal") {
      terminalHost(active.id).querySelector("textarea")?.focus({ preventScroll: true });
    } else openFileButton.current?.focus();
  });
  const shown =
    active !== undefined && active.kind === "file" ? (states.get(active.path) ?? CLEAN) : CLEAN;

  const markdownView = (tab: Tab): MarkdownView | undefined =>
    tab.kind !== "file" || !opensAsMarkdown(tab.path)
      ? undefined
      : (views.get(tab.path) ?? (tab.line === undefined ? "document" : "source"));

  const activeView = active === undefined ? undefined : markdownView(active);

  const chooseView = (path: string, view: MarkdownView): void => {
    setViews((before) => new Map(before).set(path, view));
    if (view === "document") cursorStore.set(documentSlotKey(pane.id, path), null);
  };

  const showView = (path: string, view: MarkdownView): void => {
    flushSync(() => chooseView(path, view));
    opened.current.get(path)?.focus();
  };

  const nothingToEscape = (event: KeyboardEvent): boolean => {
    const target = event.composedPath()[0];

    if (active?.kind !== "file") return false;
    if (!(target instanceof HTMLElement && target.isContentEditable)) return false;
    const { selections = [] } = opened.current.get(active.path)?.editor()?.getViewState() ?? {};

    return (
      selections.length <= 1 &&
      selections.every(
        ({ start, end }) => start.line === end.line && start.character === end.character,
      )
    );
  };

  const save = (overwrite: boolean): void => {
    if (active !== undefined && active.kind === "file") {
      void opened.current.get(active.path)?.ask.save(overwrite);
    }
  };

  const pruneFileTab = (path: string): void => {
    opened.current.delete(path);
    setStates((before) => pruneMapKey(before, path));
    setProblems((before) => pruneMapKey(before, path));
    setReviews((before) => pruneMapKey(before, path));
    setViews((before) => pruneMapKey(before, path));
    onDocumentClosed?.(path);
  };

  const tabDrop = dropTarget?.kind === "tabs" && dropTarget.paneId === pane.id ? dropTarget : null;

  return (
    <div
      onKeyDownCapture={(event) => {
        if (event.key === "Escape") {
          escapeUnused.current = zoomed && nothingToEscape(event.nativeEvent);
        }
        if (
          active?.kind !== "file" ||
          activeView === undefined ||
          event.key.toLowerCase() !== "v" ||
          !event.shiftKey ||
          event.altKey ||
          !primaryModifier(event, mac)
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        showView(active.path, activeView === "document" ? "source" : "document");
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && escapeUnused.current) {
          event.stopPropagation();
          actions.dispatch("pane.zoom");
        }
      }}
      {...props(styles.pane, active?.kind === "terminal" && styles.paneOfTerminal)}
    >
      <PaneHeader edge={topStart ? "lead" : topEdge ? "top" : "inner"}>
        <div data-editor-tabs="" {...props(styles.tabsSlot)}>
          {tabs.length > 0 ? (
            <Tabs.Root
              value={activeKey}
              xstyle={editorTabStyles.root}
              onValueChange={(value) => onActivateTab(String(value))}
            >
              <span
                role="tablist"
                aria-label="Open files"
                aria-owns={tabs.map((tab) => tabId(tabKey(tab))).join(" ")}
              />
              <Tabs.List
                ref={keepChosenShown}
                role="presentation"
                xstyle={[editorTabStyles.tabs, styles.tabList]}
              >
                {tabs.map((tab) => {
                  const key = tabKey(tab);
                  const state = tab.kind === "file" ? (states.get(tab.path) ?? CLEAN) : CLEAN;
                  const toReview = tab.kind === "file" ? reviews.get(tab.path) : undefined;
                  const selected = key === activeKey;
                  const base = tabTitle(tab);
                  const inFolder = tabFolder(tab, tabs);
                  const found =
                    tab.kind === "file"
                      ? (problems.get(tab.path) ?? []).filter(
                          (item) => item.severity === "error" && during(item) === undefined,
                        ).length
                      : 0;
                  const name = tab.kind === "terminal" ? tab.title : tab.path;
                  const preview = tab.kind !== "terminal" && tab.preview === true;
                  const label =
                    tab.kind === "terminal"
                      ? `${tab.title}, terminal`
                      : tab.kind === "diff"
                        ? `${tab.path}, ${tab.scope ?? "diff"}`
                        : `${tab.path}${tab.path.startsWith("/") ? ", read-only" : ""}${state.deleted ? ", deleted" : ""}${state.dirty ? ", unsaved changes" : ""}${found === 0 ? "" : `, ${plural(found, "error")}`}${toReview === undefined || toReview === 0 ? "" : `, ${String(toReview)} to review`}`;

                  const at = tabs.indexOf(tab);
                  const keys = tabs.map(tabKey);
                  const item = (
                    <span
                      ref={selected ? keepShown : undefined}
                      role="presentation"
                      data-tab-key={key}
                      data-strip-item=""
                      onPointerDown={(event) => onTabPointerDown(tab, event)}
                      {...props(
                        editorTabStyles.item,
                        styles.tabItem,
                        selected && [
                          editorTabStyles.selected,
                          editorTabStyles.kept,
                          !state.dirty && editorTabStyles.closeShown,
                          editorTabStyles.cap("100%"),
                        ],
                        tabDrop?.beforeKey === key && styles.insertBefore,
                        draggingKey === key && styles.draggingTab,
                      )}
                    >
                      <Tabs.Tab
                        variant="bare"
                        value={key}
                        id={tabId(key)}
                        aria-controls={panelId(key)}
                        title={[
                          name,
                          ...(state.dirty ? ["Unsaved changes"] : []),
                          ...(found === 0 ? [] : [plural(found, "error")]),
                        ].join("\n")}
                        aria-label={label}
                        xstyle={[text.base, editorTabStyles.tab]}
                        onDoubleClick={() => {
                          if (preview) onPinTab(key);
                        }}
                        onAuxClick={(event) => {
                          if (event.button !== 1) return;
                          event.preventDefault();
                          onCloseTab(key);
                        }}
                        onKeyDown={(event) => {
                          if (event.key !== "Delete") return;
                          event.preventDefault();
                          onCloseTab(key);
                        }}
                      >
                        {tab.kind === "terminal" ? (
                          <Icon name="console" size="sm" />
                        ) : (
                          <span {...props(styles.fileIcon)}>
                            <FileTypeIcon path={tab.path} />
                            {found > 0 && (
                              <span
                                aria-hidden="true"
                                {...props(surfaceTheme.red, styles.errorMark)}
                              >
                                <Icon name="circle-x" size="xs" variant="filled" />
                              </span>
                            )}
                          </span>
                        )}
                        <span
                          {...props(
                            editorTabStyles.label,
                            preview && editorTabStyles.preview,
                            state.deleted && styles.deleted,
                          )}
                        >
                          {base}
                        </span>
                        {inFolder !== undefined && (
                          <span {...props(text.sm, styles.suffix, styles.folder)}>{inFolder}</span>
                        )}
                        {tab.kind === "diff" && (
                          <span {...props(text.sm, styles.suffix)}>{tab.scope ?? "diff"}</span>
                        )}
                        {toReview !== undefined && toReview > 0 && (
                          <span {...props(text.sm, styles.suffix)}>{toReview} to review</span>
                        )}
                        {state.deleted && <span {...props(text.sm, styles.suffix)}>deleted</span>}
                      </Tabs.Tab>
                      <span data-tab-close="" {...props(styles.closeSeat)}>
                        <span {...props(editorTabStyles.close)}>
                          <Button
                            size="2xs"
                            variant="ghost"
                            iconOnly
                            icon="x"
                            tabIndex={selected ? 0 : -1}
                            aria-label={`Close ${name}`}
                            onClick={() => onCloseTab(key)}
                          />
                        </span>
                        {state.dirty && (
                          <span
                            aria-hidden="true"
                            {...props(surfaceTheme.yellow, editorTabStyles.dirty, styles.unsaved)}
                          />
                        )}
                      </span>
                    </span>
                  );

                  return (
                    <ContextMenu key={key}>
                      <ContextMenuTrigger render={item} />
                      <ContextMenuContent aria-label={`Options for ${name}`}>
                        <TabMenuItems
                          folder={folder}
                          tab={tab}
                          others={keys.filter((other) => other !== key)}
                          after={keys.slice(at + 1)}
                          onClose={onCloseTabs}
                        />
                      </ContextMenuContent>
                    </ContextMenu>
                  );
                })}
                {tabDrop !== null && tabDrop.beforeKey === undefined && (
                  <span aria-hidden="true" {...props(styles.insertEnd)} />
                )}
              </Tabs.List>
            </Tabs.Root>
          ) : (
            tabDrop !== null && <span aria-hidden="true" {...props(styles.insertEnd)} />
          )}
        </div>

        <Actions>
          {active !== undefined && active.kind === "diff" && activeKey !== null && (
            <div {...props(styles.diffModeGroup)}>
              <ToggleGroup
                aria-label="Diff view mode"
                value={[active.style]}
                onValueChange={(value) => {
                  const next = value[0];

                  if (next === "unified" || next === "split") onSetDiffStyle(activeKey, next);
                }}
              >
                <Toggle value="unified">Unified</Toggle>
                <Toggle value="split">Split</Toggle>
              </ToggleGroup>
              <PaneAction
                label="Open Editable File"
                icon="file-text"
                onClick={() => onOpenFile(active.path)}
              />
            </div>
          )}
          {active?.kind === "file" && activeView !== undefined && (
            <Menu>
              <MenuTrigger
                render={<Button iconOnly icon="more-horizontal" aria-label="File options" />}
              />
              <MenuContent align="end">
                <MenuSwitchItem
                  layout="plain"
                  aria-keyshortcuts="Meta+Shift+V Control+Shift+V"
                  checked={activeView === "source"}
                  onCheckedChange={(source) =>
                    chooseView(active.path, source ? "source" : "document")
                  }
                >
                  Show Source
                </MenuSwitchItem>
              </MenuContent>
            </Menu>
          )}
          {active !== undefined && active.kind === "file" && changedPaths.has(active.path) && (
            <PaneAction
              label={`View Diff for ${baseName(active.path)}`}
              icon="diff"
              onClick={() => onOpenDiff(active.path)}
            />
          )}
          {!zoomed &&
            SPLITS.map((split) => (
              <PaneAction
                key={split.side}
                label={split.label}
                shortcut={split.shortcut}
                keys={split.keys}
                disabled={!actions.can(split.action)}
                onClick={() => actions.dispatch(split.action)}
              >
                <SplitPreviewIcon side={split.side} size="sm" />
              </PaneAction>
            ))}
          {actions.can("pane.zoom") && (
            <PaneAction
              label={zoomed ? "Restore Pane" : "Maximize Pane"}
              icon={zoomed ? "minimize" : "expand"}
              onClick={() => actions.dispatch("pane.zoom")}
            />
          )}
          {actions.can("pane.close") && (
            <PaneAction
              label="Close Pane"
              icon="x"
              onClick={() => actions.dispatch("pane.close")}
            />
          )}
          <Tooltip>
            <TooltipTrigger
              render={
                <Toggle
                  iconOnly
                  indicator="glyph"
                  aria-label="Terminal"
                  aria-keyshortcuts="Control+`"
                  pressed={terminalOpen}
                  onPressedChange={onToggleTerminal}
                >
                  <PanelToggleIcon side="bottom" visible={terminalOpen} size="sm" />
                </Toggle>
              }
            />
            <TooltipContent shortcut={["⌃", "`"]}>
              {terminalOpen ? "Hide Terminal" : "Show Terminal"}
            </TooltipContent>
          </Tooltip>
          {chat?.mark}
          {chat !== undefined && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Toggle
                    iconOnly
                    indicator="glyph"
                    aria-label="Chat"
                    aria-keyshortcuts="Meta+Alt+B Control+Alt+B"
                    pressed={chat.open}
                    onPressedChange={chat.onToggle}
                  >
                    <PanelToggleIcon side="right" visible={chat.open} size="sm" />
                  </Toggle>
                }
              />
              <TooltipContent shortcut={["⌥", "⌘", "B"]}>
                {chat.open ? "Hide Chat" : "Show Chat"}
              </TooltipContent>
            </Tooltip>
          )}
        </Actions>
      </PaneHeader>

      <PaneBody>
        {active?.kind === "file" && (
          <Breadcrumbs
            path={active.path}
            files={files}
            symbols={symbols.get(active.path)}
            cursorSlot={documentSlotKey(pane.id, active.path)}
            onSelectFile={(path) => onOpenFile(path)}
            onSelectLine={(line) => opened.current.get(active.path)?.scrollToLine(line)}
          >
            {active.path.startsWith("/") ? (
              <Badge>Read-Only</Badge>
            ) : (
              <>
                <FileTests path={active.path} />
                <FileDebug path={active.path} />
              </>
            )}
          </Breadcrumbs>
        )}

        {active?.kind === "file" && (
          <DocumentNotice
            state={shown}
            onKeepMine={() => {
              save(true);
              opened.current.get(active.path)?.focus();
            }}
            onMerge={() => {
              void opened.current.get(active.path)?.ask.merge();
              opened.current.get(active.path)?.focus();
            }}
            onTakeFile={() => {
              void opened.current.get(active.path)?.ask.takeFile();
              opened.current.get(active.path)?.focus();
            }}
          />
        )}

        <div {...props(styles.body)}>
          {active?.kind === "file" && activeView !== "document" && focused && findOpen && (
            <FindBar
              key={active.path}
              editor={() => opened.current.get(active.path)?.editor()}
              open={findOpen}
              showReplace={findReplace}
              onClose={onCloseFind}
              onToggleReplace={onToggleFindReplace}
              onSearch={(search) => opened.current.get(active.path)?.folding.showSearch(search)}
            />
          )}

          {tabs.length === 0 ? (
            <div {...props(styles.empty)}>
              <p {...props(text.sm, styles.emptyCopy)}>
                {onNewFile === undefined ? "No file is open." : "This folder is empty."}
              </p>
              <Button
                ref={openFileButton}
                size="md"
                variant="outline"
                icon={onNewFile === undefined ? "file" : "file-add"}
                onClick={onNewFile ?? onQuickOpen}
              >
                {onNewFile === undefined ? "Open File" : "New File"}
              </Button>
            </div>
          ) : (
            tabs.map((tab) => {
              const key = tabKey(tab);
              const shownPanel = key === activeKey;

              return (
                <EditorTabPanel
                  key={key}
                  id={panelId(key)}
                  labelledBy={tabId(key)}
                  hidden={!shownPanel}
                  label={tabTitle(tab)}
                  onDoubleClick={() => {
                    if (tab.kind !== "terminal" && tab.preview === true) onPinTab(key);
                  }}
                  onClose={() => onCloseTab(key)}
                  onUnmount={() => {
                    if (tab.kind === "file") pruneFileTab(tab.path);
                  }}
                >
                  {tab.kind === "file" ? (
                    <DocumentView
                      connection={connection}
                      folder={folder}
                      path={tab.path}
                      from={tab.from}
                      line={tab.line}
                      active={shownPanel && focused}
                      settings={settings}
                      onState={(state) => {
                        setStates((before) => new Map(before).set(tab.path, state));
                        if (state.dirty && tab.preview === true) onPinTab(key);
                      }}
                      onDiagnostics={(diagnostics) => {
                        setProblems((before) => new Map(before).set(tab.path, diagnostics.items));
                        onDiagnosticsChange(tab.path, diagnostics);
                      }}
                      onCursor={(cursor) =>
                        cursorStore.set(documentSlotKey(pane.id, tab.path), cursor)
                      }
                      onSymbols={(found) => onSymbolsChange(tab.path, found)}
                      onReview={(count) =>
                        setReviews((before) =>
                          count === undefined
                            ? pruneMapKey(before, tab.path)
                            : before.get(tab.path) === count
                              ? before
                              : new Map(before).set(tab.path, count),
                        )
                      }
                      onRemoved={() => onCloseTab(key)}
                      onOpened={(document) => {
                        opened.current.set(tab.path, document);
                        onDocumentOpened?.(tab.path, document);
                      }}
                      onNavigate={onNavigate}
                      view={markdownView(tab)}
                      onViewChange={(view) => chooseView(tab.path, view)}
                      onOpenFile={onOpenFile}
                    />
                  ) : tab.kind === "terminal" ? (
                    <TerminalSlot host={terminalHost(tab.id)} />
                  ) : (
                    <DiffDocumentView
                      key={key}
                      feed={feed}
                      ref={(handle) => {
                        if (handle === null) diffs.current.delete(key);
                        else diffs.current.set(key, handle);
                      }}
                      connection={connection}
                      folder={folder}
                      path={tab.path}
                      scope={tab.scope}
                      diffStyle={tab.style}
                      active={shownPanel && focused}
                      settings={settings}
                      onOpenFile={onOpenFile}
                    />
                  )}
                </EditorTabPanel>
              );
            })
          )}
        </div>
      </PaneBody>
    </div>
  );
}

const SPLITS: readonly {
  readonly side: "right" | "down";
  readonly label: string;
  readonly action: "pane.split.right" | "pane.split.down";
  readonly shortcut?: string[];
  readonly keys?: string;
}[] = [
  {
    side: "right",
    label: "Split Right",
    action: "pane.split.right",
    shortcut: ["⌘", "\\"],
    keys: "Meta+\\",
  },
  { side: "down", label: "Split Down", action: "pane.split.down" },
];

const styles = create({
  suffix: {
    flexShrink: 1000,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    color: role.contentTertiary,
  },
  folder: { flexShrink: 1 },
  fileIcon: { position: "relative", display: "inline-flex", flexShrink: 0 },
  errorMark: {
    position: "absolute",
    insetBlockEnd: `calc(-1 * ${space.s0_5})`,
    insetInlineEnd: `calc(-1 * ${space.s0_5})`,
    display: "inline-flex",
    borderRadius: radius.pill,
    backgroundColor: role.bgBase,
    color: role.contentAccent,
  },
  closeSeat: { position: "relative", display: "flex", flexShrink: 0 },
  unsaved: {
    position: "absolute",
    inset: 0,
    margin: "auto",
    opacity: "calc(1 - var(--_file-close-opacity))",
    pointerEvents: "none",
  },
  insertBefore: {
    "::before": {
      content: '""',
      position: "absolute",
      insetInlineStart: 0,
      insetBlock: 0,
      width: space.s0_5,
      backgroundColor: appearance.focusColor,
      pointerEvents: "none",
    },
  },
  insertEnd: {
    width: space.s0_5,
    height: control.heightSm,
    flexShrink: 0,
    backgroundColor: appearance.focusColor,
  },

  pane: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  paneOfTerminal: { borderRadius: shell.cardRadius, backgroundColor: role.bgBase },
  tabsSlot: {
    display: "flex",
    alignItems: "center",
    flex: 1,
    minWidth: 0,
    height: "100%",
    overflow: "clip",
  },
  tabList: { overflowX: "auto", overflowY: "hidden", scrollbarWidth: "none" },
  tabItem: {
    WebkitAppRegion: "no-drag",
  },
  diffModeGroup: {
    display: "flex",
    alignItems: "center",
    gap: space.s0_5,
  },
  body: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  panel: {
    display: { default: "flex", ":is([hidden])": "none" },
    flex: 1,
    minHeight: 0,
  },
  empty: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: space.s2_5,
    flex: 1,
    minHeight: 0,
  },
  emptyCopy: {
    margin: 0,
    color: role.contentTertiary,
  },
  deleted: { textDecorationLine: "line-through" },
  draggingTab: { opacity: 0.45 },
});
