import { props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import { Button } from "@nyte-ai/ui/button";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@nyte-ai/ui/menu";
import { Tabs } from "@nyte-ai/ui/tabs";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { fittingTabs, pixels, useTabRoom } from "../shared/tab-fit.ts";
import type { TabRoom } from "../shared/tab-fit.ts";
import type { WorkbenchTabId, WorkbenchViewKey } from "../workbench/model.ts";
import { workbench } from "../workbench/store.ts";
import { setWorkbenchDrag } from "../composer/file-drop.ts";
import { mentionFileAt } from "../feeds/use-folder-files.ts";
import { fileActions } from "./file-store.ts";
import type { FileTab } from "./file-store.ts";
import { editorTabStyles as styles } from "./editor-tabs.stylex.ts";

/** Focuses a file's tab once the strip has drawn it. */
export function focusFileTab(viewKey: WorkbenchViewKey, id: WorkbenchTabId): void {
  requestAnimationFrame(() => document.getElementById(`${viewKey}-file-tab-${id}`)?.focus());
}

/** The Editor's file tabs, the old editor group's tab row: the files that don't fit go into its Open Files menu. */
export function EditorTabs(input: {
  readonly viewKey: WorkbenchViewKey;
  readonly tabs: readonly FileTab[];
  readonly active: FileTab | undefined;
  readonly onClose: (id: WorkbenchTabId) => void;
  readonly leading?: ReactNode;
  /** The active file's folders, between the tabs and the actions. */
  readonly path?: ReactNode;
  /** Leads the actions, so the tabs leave it room instead of running under it. */
  readonly view?: ReactNode;
  readonly actions?: ReactNode;
}): ReactElement {
  const selected = input.active?.id;
  const [room, attachStrip, watchSize] = useTabRoom(measureFiles);
  const inactive = input.tabs.filter((file) => file.id !== selected).map((file) => file.id);
  const overflow = new Set(inactive.slice(fittingTabs(room, inactive.length)));
  const cap = room === undefined ? undefined : styles.cap(room.width);

  const focusTab = (id: WorkbenchTabId): void => {
    workbench.dispatch(input.viewKey, { kind: "activate", id });
    focusFileTab(input.viewKey, id);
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

            return (
              <span
                key={file.id}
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
                  xstyle={styles.tab}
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
    more: 0,
  };
}
