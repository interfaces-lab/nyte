import type { Connection } from "@nyte-ai/sdk/connect";
import { Button } from "@nyte-ai/ui/button";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@nyte-ai/ui/menu";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { SplitPreviewIcon } from "@nyte-ai/ui/icon";
import { control, layer, space, target } from "@nyte-ai/ui/styles/schema.stylex";
import { appearance, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { Tabs } from "@nyte-ai/ui/tabs";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useEffectEvent, useId, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, ReactElement, ReactNode } from "react";
import { editorTabStyles } from "../editor/editor-tabs.stylex.ts";
import { shell } from "../theme/schema.stylex.ts";
import { Breadcrumbs } from "./breadcrumbs.tsx";
import { DiffDocumentView } from "./diff-document.tsx";
import { DocumentView } from "./document.tsx";
import type { DocumentDiagnostics, DocumentHandle, DocumentState } from "./document.tsx";
import { FindBar } from "./find-bar.tsx";
import { baseName } from "./format.ts";
import type { DefinitionTarget } from "./lsp.ts";
import type { DeviceSettings } from "./settings/device.ts";
import { MAX_PANES, activeTab, tabKey } from "./split-layout.ts";
import type { DiffStyle, Pane, SplitDirection, Tab } from "./split-layout.ts";
import type { CursorLocation } from "./status-bar.tsx";
import { flattenDocumentSymbols } from "./symbols.ts";
import type { DocumentSymbol } from "./symbols.ts";
import { TabBoundary } from "./tab-boundary.tsx";
import { pruneMapKey } from "./tab-drag.ts";
import type { DropTarget, PaneDropZone } from "./tab-drag.ts";

const CLEAN: DocumentState = {
  dirty: false,
  deleted: false,
  conflict: false,
  diagnostics: { errors: 0, warnings: 0, items: [] },
};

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
  paneCount,
  focused,
  zoomed,
  topEdge,
  files,
  changedPaths,
  leadingInset,
  findOpen,
  findReplace,
  dropTarget,
  draggingKey,
  onShowSidebar,
  onFocus,
  onActivateTab,
  onPinTab,
  onCloseTab,
  onTabPointerDown,
  onOpenFile,
  onOpenDiff,
  onNavigate,
  onSetDiffStyle,
  onSplit,
  onToggleZoom,
  onClosePane,
  onQuickOpen,
  onCloseFind,
  onToggleFindReplace,
  onCursorChange,
  onDiagnosticsChange,
  onSymbolsChange,
  onDocumentOpened,
  onDocumentClosed,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly settings: DeviceSettings;
  readonly pane: Pane;
  readonly paneCount: number;
  readonly focused: boolean;
  readonly zoomed: boolean;
  readonly topEdge: boolean;
  readonly files: readonly string[];
  readonly changedPaths: ReadonlySet<string>;
  readonly leadingInset: boolean;
  readonly findOpen: boolean;
  readonly findReplace: boolean;
  readonly dropTarget: DropTarget | null;
  readonly draggingKey: string | null;
  readonly onShowSidebar: () => void;
  readonly onFocus: () => void;
  readonly onActivateTab: (key: string) => void;
  readonly onPinTab: (key: string) => void;
  readonly onCloseTab: (key: string) => void;
  readonly onTabPointerDown: (tab: Tab, event: ReactPointerEvent<HTMLElement>) => void;
  readonly onOpenFile: (path: string) => void;
  readonly onOpenDiff: (path: string) => void;
  readonly onNavigate: (target: DefinitionTarget, inSplit: boolean) => void;
  readonly onSetDiffStyle: (key: string, style: DiffStyle) => void;
  readonly onSplit: (direction: SplitDirection) => void;
  readonly onToggleZoom: () => void;
  readonly onClosePane: () => void;
  readonly onQuickOpen: () => void;
  readonly onCloseFind: () => void;
  readonly onToggleFindReplace: () => void;
  readonly onCursorChange: (path: string, cursor: CursorLocation | null) => void;
  readonly onDiagnosticsChange: (path: string, diagnostics: DocumentDiagnostics) => void;
  readonly onSymbolsChange: (path: string, symbols: readonly DocumentSymbol[]) => void;
  readonly onDocumentOpened?: (path: string, document: DocumentHandle) => void;
  readonly onDocumentClosed?: (path: string) => void;
}): ReactElement {
  const [states, setStates] = useState<ReadonlyMap<string, DocumentState>>(new Map());
  const [cursors, setCursors] = useState<ReadonlyMap<string, CursorLocation | null>>(new Map());
  const [symbolsByPath, setSymbolsByPath] = useState<
    ReadonlyMap<string, readonly DocumentSymbol[]>
  >(new Map());
  const opened = useRef(new Map<string, DocumentHandle>());
  const ids = useId();

  const tabId = (key: string): string => `${ids}-tab-${encodeURIComponent(key)}`;
  const panelId = (key: string): string => `${ids}-panel-${encodeURIComponent(key)}`;
  const active = activeTab(pane);
  const activeKey = pane.activeKey;
  const shown =
    active !== undefined && active.kind === "file" ? (states.get(active.path) ?? CLEAN) : CLEAN;
  const activeCursor =
    active !== undefined && active.kind === "file" ? (cursors.get(active.path) ?? null) : null;
  const flatSymbols =
    active !== undefined && active.kind === "file"
      ? flattenDocumentSymbols(symbolsByPath.get(active.path) ?? [])
      : [];
  const singlePane = paneCount <= 1;
  const canSplit = paneCount < MAX_PANES;

  const save = (overwrite: boolean): void => {
    if (active !== undefined && active.kind === "file") {
      void opened.current.get(active.path)?.save(overwrite);
    }
  };

  const pruneFileTab = (path: string): void => {
    opened.current.delete(path);
    setStates((before) => pruneMapKey(before, path));
    setCursors((before) => pruneMapKey(before, path));
    setSymbolsByPath((before) => pruneMapKey(before, path));
    onDocumentClosed?.(path);
  };

  const tabDrop = dropTarget?.kind === "tabs" && dropTarget.paneId === pane.id ? dropTarget : null;
  const paneDropZone: PaneDropZone | null =
    dropTarget?.kind === "pane" && dropTarget.paneId === pane.id ? dropTarget.zone : null;

  return (
    <section
      aria-label={active === undefined ? "Editor pane" : active.path}
      data-editor-pane={pane.id}
      data-focused={focused ? "true" : undefined}
      onPointerDown={onFocus}
      onKeyDown={(event) => {
        if (event.key !== "s" || !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        save(false);
      }}
      {...props(styles.pane)}
    >
      <div
        data-editor-tabs=""
        {...props(
          styles.header,
          topEdge && styles.headerTitlebar,
          leadingInset && styles.headerLeadingInset,
        )}
      >
        {leadingInset && (
          <div {...props(styles.leadingAction)}>
            <Button
              size="md"
              variant="ghost"
              iconOnly
              icon="panel-left"
              aria-label="Show sidebar"
              onClick={onShowSidebar}
            />
          </div>
        )}
        <div {...props(styles.tabsSlot)}>
          {pane.tabs.length > 0 ? (
            <Tabs.Root
              value={activeKey}
              xstyle={editorTabStyles.root}
              onValueChange={(value) => onActivateTab(String(value))}
            >
              <Tabs.List aria-label="Open files" xstyle={editorTabStyles.tabs}>
                {pane.tabs.map((tab) => {
                  const key = tabKey(tab);
                  const state = tab.kind === "file" ? (states.get(tab.path) ?? CLEAN) : CLEAN;
                  const selected = key === activeKey;
                  const base = baseName(tab.path);
                  const label =
                    tab.kind === "diff"
                      ? `${tab.path}, diff`
                      : `${tab.path}${state.deleted ? ", deleted" : ""}${state.dirty ? ", unsaved changes" : ""}`;

                  return (
                    <span
                      key={key}
                      role="presentation"
                      data-tab-key={key}
                      onPointerDown={(event) => onTabPointerDown(tab, event)}
                      {...props(
                        editorTabStyles.item,
                        styles.tabItem,
                        selected && [
                          editorTabStyles.selected,
                          editorTabStyles.kept,
                          editorTabStyles.closeShown,
                        ],
                        tabDrop?.beforeKey === key && editorTabStyles.insertBefore,
                        draggingKey === key && styles.draggingTab,
                      )}
                    >
                      <Tabs.Tab
                        variant="bare"
                        value={key}
                        id={tabId(key)}
                        aria-controls={panelId(key)}
                        title={tab.path}
                        aria-label={label}
                        xstyle={editorTabStyles.tab}
                        onDoubleClick={() => {
                          if (tab.preview === true) onPinTab(key);
                        }}
                        onAuxClick={(event) => {
                          if (event.button !== 1) return;
                          event.preventDefault();
                          onCloseTab(key);
                        }}
                      >
                        <FileTypeIcon path={tab.path} />
                        <span
                          {...props(
                            editorTabStyles.label,
                            tab.preview === true && editorTabStyles.preview,
                            state.deleted && styles.deleted,
                          )}
                        >
                          {base}
                        </span>
                        {tab.kind === "diff" && (
                          <span {...props(editorTabStyles.suffix)}>diff</span>
                        )}
                        {state.deleted && <span {...props(editorTabStyles.suffix)}>deleted</span>}
                        {state.diagnostics.errors > 0 && (
                          <span
                            aria-hidden="true"
                            {...props(surfaceTheme.red, editorTabStyles.dirty)}
                          />
                        )}
                        {state.dirty && (
                          <span
                            aria-hidden="true"
                            {...props(surfaceTheme.yellow, editorTabStyles.dirty)}
                          />
                        )}
                      </Tabs.Tab>
                      <span data-tab-close="" {...props(editorTabStyles.close)}>
                        <Button
                          size="2xs"
                          variant="ghost"
                          iconOnly
                          icon="x"
                          tabIndex={selected ? 0 : -1}
                          aria-label={`Close ${tab.path}`}
                          onClick={() => onCloseTab(key)}
                        />
                      </span>
                    </span>
                  );
                })}
                {tabDrop !== null && tabDrop.beforeKey === undefined && (
                  <span aria-hidden="true" {...props(editorTabStyles.insertEnd)} />
                )}
              </Tabs.List>
            </Tabs.Root>
          ) : (
            <>
              {tabDrop !== null && (
                <span aria-hidden="true" {...props(editorTabStyles.insertEnd)} />
              )}
              <span {...props(styles.emptyTitle)}>{baseName(folder)}</span>
            </>
          )}
        </div>

        <div {...props(styles.navActions)}>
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
                <Toggle value="unified" size="sm">
                  Unified
                </Toggle>
                <Toggle value="split" size="sm">
                  Split
                </Toggle>
              </ToggleGroup>
              <Button
                size="sm"
                variant="ghost"
                iconOnly
                icon="file-text"
                aria-label="Open editable file"
                onClick={() => onOpenFile(active.path)}
              />
            </div>
          )}
          {active !== undefined && active.kind === "file" && changedPaths.has(active.path) && (
            <Button
              size="sm"
              variant="ghost"
              iconOnly
              icon="diff"
              aria-label={`View diff for ${active.path}`}
              onClick={() => onOpenDiff(active.path)}
            />
          )}
          <div role="toolbar" aria-label="Pane actions" {...props(styles.paneControls)}>
            {(["right", "down"] as const).map((side) => (
              <SplitPaneButton
                key={side}
                side={side}
                disabled={!canSplit}
                onSplit={() => onSplit(side)}
              />
            ))}
            {!singlePane && (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      iconOnly
                      icon="more-horizontal"
                      aria-label="More pane actions"
                    />
                  }
                />
                <MenuContent align="end">
                  <MenuItem icon={zoomed ? "minimize" : "expand"} onClick={onToggleZoom}>
                    {zoomed ? "Restore Pane" : "Zoom Pane"}
                  </MenuItem>
                  <MenuItem icon="x" onClick={onClosePane}>
                    Close Pane
                  </MenuItem>
                </MenuContent>
              </Menu>
            )}
          </div>
        </div>
      </div>

      <div
        data-editor-card=""
        {...props(styles.card, !singlePane && focused && styles.cardFocused)}
      >
        {active?.kind === "file" && (
          <Breadcrumbs
            path={active.path}
            files={files}
            symbols={flatSymbols}
            caretLine={activeCursor?.line}
            onSelectFile={(path) => onOpenFile(path)}
            onSelectLine={(line) => opened.current.get(active.path)?.scrollToLine(line)}
          />
        )}

        {shown.conflict && active !== undefined && active.kind === "file" && (
          <div role="alert" {...props(styles.conflict, hairline.blockEnd)}>
            <span>The file changed on disk under your unsaved changes.</span>
            <Button size="sm" variant="outline" onClick={() => save(true)}>
              Keep Mine
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void connection.call("documents.reload", {
                  folder,
                  path: active.path,
                  merge: true,
                });
              }}
            >
              Merge
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                void connection.call("documents.reload", { folder, path: active.path });
              }}
            >
              Take the File&apos;s
            </Button>
          </div>
        )}

        <div {...props(styles.body)}>
          {active?.kind === "file" && focused && findOpen && (
            <FindBar
              key={active.path}
              editor={() => opened.current.get(active.path)?.editor()}
              open={findOpen}
              showReplace={findReplace}
              onClose={onCloseFind}
              onToggleReplace={onToggleFindReplace}
            />
          )}

          {pane.tabs.length === 0 ? (
            <div {...props(styles.empty)}>
              <p {...props(styles.emptyCopy)}>Open a file from the explorer.</p>
              <Button size="md" variant="outline" icon="file" onClick={onQuickOpen}>
                Open File
              </Button>
            </div>
          ) : (
            pane.tabs.map((tab) => {
              const key = tabKey(tab);
              const shownPanel = key === activeKey;

              return (
                <EditorTabPanel
                  key={key}
                  id={panelId(key)}
                  labelledBy={tabId(key)}
                  hidden={!shownPanel}
                  label={baseName(tab.path)}
                  onDoubleClick={() => {
                    if (tab.preview === true) onPinTab(key);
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
                      line={tab.line}
                      settings={settings}
                      onState={(state) => {
                        setStates((before) => new Map(before).set(tab.path, state));
                        onDiagnosticsChange(tab.path, state.diagnostics);
                        if (state.dirty && tab.preview === true) onPinTab(key);
                      }}
                      onCursor={(cursor) => {
                        setCursors((before) => {
                          const prev = before.get(tab.path) ?? null;

                          if (prev?.line === cursor?.line && prev?.column === cursor?.column) {
                            return before;
                          }

                          return new Map(before).set(tab.path, cursor);
                        });
                        onCursorChange(tab.path, cursor);
                      }}
                      onSymbols={(symbols) => {
                        setSymbolsByPath((before) => new Map(before).set(tab.path, symbols));
                        onSymbolsChange(tab.path, symbols);
                      }}
                      onOpened={(document) => {
                        opened.current.set(tab.path, document);
                        onDocumentOpened?.(tab.path, document);
                      }}
                      onNavigate={onNavigate}
                    />
                  ) : (
                    <DiffDocumentView
                      connection={connection}
                      folder={folder}
                      path={tab.path}
                      diffStyle={tab.style}
                      settings={settings}
                      onOpenFile={onOpenFile}
                    />
                  )}
                </EditorTabPanel>
              );
            })
          )}
        </div>
      </div>

      {paneDropZone !== null && (
        <div
          aria-hidden="true"
          {...props(
            styles.dropOverlay,
            paneDropZone === "left" && styles.dropLeft,
            paneDropZone === "right" && styles.dropRight,
            paneDropZone === "top" && styles.dropTop,
            paneDropZone === "bottom" && styles.dropBottom,
            paneDropZone === "center" && styles.dropCenter,
          )}
        />
      )}
    </section>
  );
}

const SPLIT_LABELS = { right: "Split Right", down: "Split Down" } as const;

function SplitPaneButton({
  side,
  disabled,
  onSplit,
}: {
  readonly side: SplitDirection;
  readonly disabled: boolean;
  readonly onSplit: () => void;
}): ReactElement {
  const label = SPLIT_LABELS[side];

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            iconOnly
            aria-label={label}
            aria-keyshortcuts={side === "right" ? "Meta+\\" : undefined}
            disabled={disabled}
            onClick={onSplit}
            title={undefined}
          >
            <SplitPreviewIcon side={side} />
          </Button>
        }
      />
      <TooltipContent shortcut={side === "right" ? ["⌘", "\\"] : undefined}>{label}</TooltipContent>
    </Tooltip>
  );
}

const styles = create({
  pane: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  card: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    borderRadius: shell.insetCardRadius,
    backgroundColor: role.surfaceMaterial,
    boxShadow: `0 0 0 1px ${role.strokeQuaternary}`,
    overflow: "clip",
  },
  cardFocused: {
    boxShadow: `0 0 0 1px ${role.strokeTertiary}`,
  },
  header: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    height: control.heightLg,
    flexShrink: 0,
  },
  headerTitlebar: {
    height: shell.titlebarHeight,
    WebkitAppRegion: "drag",
  },
  headerLeadingInset: {
    paddingInlineStart: `max(${shell.trafficLightInset}, 10px)`,
  },
  leadingAction: {
    display: "flex",
    alignItems: "center",
    flexShrink: 0,
    WebkitAppRegion: "no-drag",
  },
  tabsSlot: {
    display: "flex",
    alignItems: "center",
    flex: 1,
    minWidth: 0,
    height: "100%",
    overflow: "clip",
  },
  tabItem: {
    WebkitAppRegion: "no-drag",
  },
  emptyTitle: {
    paddingInlineStart: space.s1_5,
    color: role.contentTertiary,
    fontSize: type.fontSm,
  },
  navActions: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    flexShrink: 0,
    WebkitAppRegion: "no-drag",
  },
  diffModeGroup: {
    display: "flex",
    alignItems: "center",
    gap: space.s0_5,
  },
  paneControls: {
    display: "flex",
    alignItems: "center",
    gap: target.gap,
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
    fontSize: type.fontSm,
  },
  deleted: { textDecorationLine: "line-through" },
  draggingTab: { opacity: 0.45 },
  dropOverlay: {
    position: "absolute",
    zIndex: layer.floatingContent,
    pointerEvents: "none",
    backgroundColor: role.bgMutedTranslucent,
    outlineWidth: 2,
    outlineStyle: "solid",
    outlineOffset: -2,
    outlineColor: appearance.focusColor,
    borderRadius: shell.insetCardRadius,
  },
  dropLeft: { insetBlock: 0, insetInlineStart: 0, width: "50%" },
  dropRight: { insetBlock: 0, insetInlineEnd: 0, width: "50%" },
  dropTop: { insetInline: 0, insetBlockStart: 0, height: "50%" },
  dropBottom: { insetInline: 0, insetBlockEnd: 0, height: "50%" },
  dropCenter: { inset: 0 },
  conflict: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    paddingBlock: space.s1,
    paddingInline: space.s3,
    color: role.contentSecondary,
    fontSize: type.fontSm,
    flexShrink: 0,
  },
});
