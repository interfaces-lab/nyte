import { props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import { Button } from "@nyte-ai/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@nyte-ai/ui/context-menu";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@nyte-ai/ui/menu";
import { Tabs } from "@nyte-ai/ui/tabs";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { fittingTabs, pixels, useTabRoom } from "../shared/tab-fit.ts";
import type { TabRoom } from "../shared/tab-fit.ts";
import type { WorkbenchTabId, WorkbenchViewKey } from "../workbench/model.ts";
import { workbench } from "../workbench/store.ts";
import { setWorkbenchDrag } from "../composer/file-drop.ts";
import { mentionFileAt } from "../lib/use-folder-files.ts";
import { canReveal, getShellBridge, revealLabel } from "../lib/shell-bridge.ts";
import { opensInBrowser } from "../browser/browser-kind.ts";
import { fileActions } from "./file-store.ts";
import type { FileTab } from "./file-store.ts";
import { editorTabStyles as styles } from "../editing/editor-tabs.stylex.ts";

export function EditorTabs(input: {
  readonly viewKey: WorkbenchViewKey;
  readonly tabs: readonly FileTab[];
  readonly active: FileTab | undefined;
  readonly onClose: (id: WorkbenchTabId) => void;
  readonly leading?: ReactNode;
  readonly path?: ReactNode;
  readonly view?: ReactNode;
  readonly actions?: ReactNode;
  readonly onOpenInBrowser: (file: FileTab) => void;
  readonly onCopyPath: (path: string) => void;
}): ReactElement {
  const bridge = getShellBridge();
  const selected = input.active?.id;
  const [room, attachStrip, watchSize] = useTabRoom(measureFiles);
  const inactive = input.tabs.filter((file) => file.id !== selected).map((file) => file.id);
  const overflow = new Set(inactive.slice(fittingTabs(room, inactive.length)));
  const cap = room === undefined ? undefined : styles.cap(`${String(room.width)}px`);

  const focusTab = (id: WorkbenchTabId): void => {
    workbench.dispatch(input.viewKey, { kind: "activate", id });
    requestAnimationFrame(() =>
      document.getElementById(`${input.viewKey}-file-tab-${id}`)?.focus(),
    );
  };

  return (
    <div ref={attachStrip} data-editor-tabs="" {...props(styles.row)}>
      {input.leading}
      <Tabs.Root
        data-file-track=""
        value={selected ?? null}
        xstyle={styles.root}
        onValueChange={(id) => workbench.dispatch(input.viewKey, { kind: "activate", id })}
      >
        <Tabs.List aria-label="Open files" xstyle={styles.tabs}>
          {input.tabs.map((file) => {
            const name = file.displayPath.split(/[\\/]/).at(-1) ?? file.displayPath;
            const active = file.id === selected;

            if (overflow.has(file.id)) return null;

            const item = (
              <span
                ref={active ? watchSize : undefined}
                role="presentation"
                data-editor-file={file.id}
                data-file-active={active ? "" : undefined}
                {...props(styles.item, active && [styles.selected, styles.kept, cap])}
              >
                <Tabs.Tab
                  variant="bare"
                  id={`${input.viewKey}-file-tab-${file.id}`}
                  value={file.id}
                  aria-controls={`${input.viewKey}-file-panel-${file.id}`}
                  aria-label={`${file.displayPath}${file.dirty ? ", unsaved changes" : ""}`}
                  title={file.displayPath}
                  draggable
                  xstyle={[text.base, styles.tab]}
                  onDragStart={(event) => {
                    event.dataTransfer.setData("text/plain", file.displayPath);
                    setWorkbenchDrag([
                      { ...mentionFileAt(file.path, "file"), displayPath: file.displayPath },
                    ]);
                  }}
                  onDragEnd={() => setWorkbenchDrag([])}
                  onDoubleClick={() => fileActions.pin(input.viewKey, file.id)}
                  onAuxClick={(event) => {
                    if (event.button !== 1) return;
                    event.preventDefault();
                    input.onClose(file.id);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Delete") return;
                    event.preventDefault();
                    input.onClose(file.id);
                  }}
                >
                  <FileTypeIcon path={file.path} />
                  <span {...props(styles.label, file.preview && styles.preview)}>{name}</span>
                  {file.dirty && (
                    <span aria-hidden="true" {...props(surfaceTheme.yellow, styles.dirty)} />
                  )}
                </Tabs.Tab>
                <span {...props(styles.close)}>
                  <Button
                    size="2xs"
                    variant="ghost"
                    iconOnly
                    icon="x"
                    tabIndex={active ? 0 : -1}
                    aria-label={`Close ${file.displayPath}`}
                    onClick={() => input.onClose(file.id)}
                  />
                </span>
              </span>
            );

            return (
              <ContextMenu key={file.id}>
                <ContextMenuTrigger render={item} />
                <ContextMenuContent aria-label={`${file.displayPath} actions`}>
                  {opensInBrowser(file.path) && (
                    <>
                      <ContextMenuItem icon="globe" onClick={() => input.onOpenInBrowser(file)}>
                        Open in Browser
                      </ContextMenuItem>
                      <ContextMenuSeparator />
                    </>
                  )}
                  <ContextMenuItem icon="copy" onClick={() => input.onCopyPath(file.path)}>
                    Copy Path
                  </ContextMenuItem>
                  {canReveal() && (
                    <ContextMenuItem
                      icon="folder-open"
                      onClick={() => void bridge.revealInFolder(file.path)}
                    >
                      {revealLabel(bridge.platform)}
                    </ContextMenuItem>
                  )}
                  <ContextMenuSeparator />
                  <ContextMenuItem icon="x" onClick={() => input.onClose(file.id)}>
                    Close Tab
                  </ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>
            );
          })}
        </Tabs.List>
      </Tabs.Root>
      {input.path}
      <span ref={watchSize} data-file-actions="" {...props(styles.actions)}>
        {input.view}
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="sm"
                iconOnly
                icon="chevron-down"
                aria-label="Open files"
                title="Open files"
                disabled={input.tabs.length === 0}
              />
            }
          />
          <MenuContent align="end">
            {input.tabs.map((file) => (
              <MenuItem
                key={file.id}
                icon={file.id === selected ? "checkmark" : undefined}
                aria-current={file.id === selected ? "true" : undefined}
                onClick={() => focusTab(file.id)}
              >
                <span {...props(styles.path)}>{file.displayPath}</span>
              </MenuItem>
            ))}
          </MenuContent>
        </Menu>
        {input.actions}
      </span>
    </div>
  );
}

function measureFiles(row: HTMLElement): TabRoom | undefined {
  const track = row.querySelector<HTMLElement>("[data-file-track]");
  const actions = row.querySelector<HTMLElement>("[data-file-actions]");
  const active = row.querySelector<HTMLElement>("[data-file-active]");
  const list = row.querySelector<HTMLElement>('[data-file-track] [role="tablist"]');

  if (track === null || actions === null || active === null || list === null) return undefined;
  const start = track.getBoundingClientRect();
  const end = actions.getBoundingClientRect();
  const gaps = track.nextElementSibling === actions ? 1 : 2;

  return {
    width: Math.floor(
      (getComputedStyle(row).direction === "rtl"
        ? start.right - end.right
        : end.left - start.left) -
        gaps * pixels(getComputedStyle(row).columnGap),
    ),
    active: active.offsetWidth,
    tab: pixels(getComputedStyle(active).minWidth) + pixels(getComputedStyle(list).columnGap),
  };
}
