import { props } from "@stylexjs/stylex";
import { useRef } from "react";
import type { DragEvent, ReactElement, ReactNode } from "react";
import { Button } from "@nyte-ai/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@nyte-ai/ui/context-menu";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@nyte-ai/ui/menu";
import { Tabs } from "@nyte-ai/ui/tabs";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { MOVE_SHORTCUTS, readMoveStep } from "../components/sortable-strip.tsx";
import { fittingTabs, pixels, useTabRoom } from "../components/tab-fit.ts";
import type { TabRoom } from "../components/tab-fit.ts";
import { nyte } from "../contract/nyte.ts";
import { mentionFileAt } from "../data/files.ts";
import { setWorkbenchDrag } from "../references/composer-file-drop.ts";
import type { EditorGroupId, WorkbenchTabId, WorkbenchViewKey } from "../workbench/model.ts";
import { workbench } from "../workbench/store.ts";
import { FILE_TAB_DRAG, focusFileTab, useEditorDrop } from "./editor-drop.ts";
import { fileActions } from "./file-store.ts";
import type { FileGroup } from "./file-store.ts";
import { editorTabStyles as styles } from "./editor-tabs.stylex.ts";
import { FileTabMenuItems } from "./file-tab-menu.tsx";

export function EditorTabs(input: {
  readonly viewKey: WorkbenchViewKey;
  readonly group: FileGroup;
  readonly index: number;
  readonly focused: boolean;
  readonly many: boolean;
  readonly onClose: (id: WorkbenchTabId) => void;
  readonly onCloseGroup: (group: EditorGroupId) => void;
  readonly leading?: ReactNode;
  /** Sits after the tabs and takes the room they leave. */
  readonly path?: ReactNode;
  /** Leads the group's actions, so the tabs leave it room instead of running under it. */
  readonly view?: ReactNode;
  readonly actions?: ReactNode;
  /** The Editor is the window's main area: its file actions live in the title bar, and an open tab shows its close button. */
  readonly main: boolean;
  /** The folder that tells a tab apart from another open file of the same name, by display path. */
  readonly suffixes: ReadonlyMap<string, string>;
}): ReactElement {
  const track = useRef<HTMLDivElement>(null);
  const group = input.group;
  const selected = group.active?.id;
  const [room, attachStrip, watchSize] = useTabRoom(measureFiles);
  const inactive = group.tabs.filter((file) => file.id !== selected).map((file) => file.id);
  const overflow = new Set(inactive.slice(fittingTabs(room, inactive.length)));
  const cap = room === undefined ? undefined : styles.cap(room.width);

  const focusTab = (id: WorkbenchTabId): void => {
    workbench.dispatch(input.viewKey, { kind: "activate", id });
    focusFileTab(input.viewKey, id);
  };

  const beforeTab = (event: DragEvent<HTMLElement>): WorkbenchTabId | null => {
    const list = track.current;

    if (list === null) return null;
    const rtl = getComputedStyle(list).direction === "rtl";

    for (const tab of list.querySelectorAll<HTMLElement>("[data-editor-file]")) {
      const bounds = tab.getBoundingClientRect();
      const middle = bounds.left + bounds.width / 2;

      if (rtl ? event.clientX > middle : event.clientX < middle) {
        return tab.dataset.editorFile ?? null;
      }
    }

    return null;
  };

  const drop = useEditorDrop({
    viewKey: input.viewKey,
    group,
    focused: input.focused,
    hover: (event) => ({ before: beforeTab(event) }),
    target: (event) => ({ kind: "tabs", group: group.id, before: beforeTab(event) }),
  });

  return (
    <div
      ref={attachStrip}
      id={`${input.viewKey}-file-tabs-${group.id}`}
      data-editor-tabs=""
      data-focused={input.focused ? "" : undefined}
      {...props(styles.row, input.many && input.index > 0 && hairline.inlineStart)}
      {...drop.handlers}
    >
      {input.many && input.focused && <span aria-hidden="true" {...props(styles.focused)} />}
      {input.leading}
      <Tabs.Root
        data-file-track=""
        value={selected ?? null}
        xstyle={styles.root}
        onValueChange={(id) => workbench.dispatch(input.viewKey, { kind: "activate", id })}
      >
        <Tabs.List
          ref={track}
          aria-label={`Editor group ${String(input.index + 1)} files${input.focused ? ", focused" : ""}`}
          xstyle={styles.tabs}
        >
          {group.tabs.map((file, index) => {
            const name = file.displayPath.split(/[\\/]/).at(-1) ?? file.displayPath;
            const active = file.id === selected;
            const suffix = input.suffixes.get(file.displayPath);

            if (overflow.has(file.id)) return null;

            return (
              <ContextMenu key={file.id}>
                <ContextMenuTrigger
                  render={
                    <span
                      ref={active ? watchSize : undefined}
                      role="presentation"
                      data-editor-file={file.id}
                      data-file-active={active ? "" : undefined}
                      {...props(
                        styles.item,
                        active && [styles.selected, styles.kept, cap],
                        active && input.main && styles.closeShown,
                        drop.hover?.before === file.id && styles.insertBefore,
                      )}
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
                          event.dataTransfer.setData(FILE_TAB_DRAG, file.id);
                          event.dataTransfer.setData("text/plain", file.displayPath);
                          event.dataTransfer.effectAllowed = "move";
                          setWorkbenchDrag([
                            { ...mentionFileAt(file.path, "file"), displayPath: file.displayPath },
                          ]);
                        }}
                        onDragEnd={() => {
                          drop.clear();
                          setWorkbenchDrag([]);
                        }}
                        onDoubleClick={() => fileActions.pin(input.viewKey, file.id)}
                        onAuxClick={(event) => {
                          if (event.button !== 1) return;
                          event.preventDefault();
                          input.onClose(file.id);
                        }}
                        aria-keyshortcuts={MOVE_SHORTCUTS}
                        onKeyDown={(event) => {
                          if (event.key === "Delete") {
                            event.preventDefault();
                            input.onClose(file.id);

                            return;
                          }

                          const direction = readMoveStep(event);

                          if (direction === 0) return;

                          const step =
                            getComputedStyle(event.currentTarget).direction === "rtl"
                              ? -direction
                              : direction;

                          if (group.tabs[index + step] === undefined) return;
                          event.preventDefault();
                          fileActions.place(
                            input.viewKey,
                            { kind: "tab", id: file.id },
                            {
                              kind: "tabs",
                              group: group.id,
                              before:
                                step < 0
                                  ? (group.tabs[index - 1]?.id ?? null)
                                  : (group.tabs[index + 2]?.id ?? null),
                            },
                          );
                          focusFileTab(input.viewKey, file.id);
                        }}
                      >
                        <FileTypeIcon path={file.path} />
                        <span {...props(styles.label, file.preview && styles.preview)}>{name}</span>
                        {suffix !== undefined && <span {...props(styles.suffix)}>{suffix}</span>}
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
                  }
                />
                <ContextMenuContent aria-label={`${name} actions`}>
                  <FileTabMenuItems
                    viewKey={input.viewKey}
                    file={file}
                    onClose={() => input.onClose(file.id)}
                    onCloseOthers={() => {
                      for (const other of group.tabs) {
                        if (other.id !== file.id && !other.dirty && !other.saving) {
                          fileActions.close(input.viewKey, other.id);
                        }
                      }
                      focusTab(file.id);
                    }}
                  />
                </ContextMenuContent>
              </ContextMenu>
            );
          })}
          {drop.hover?.before === null && <span aria-hidden="true" {...props(styles.insertEnd)} />}
        </Tabs.List>
      </Tabs.Root>
      {input.path}
      <span ref={watchSize} data-file-actions="" {...props(styles.actions)}>
        {input.view}
        {!input.main && (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="sm"
                  iconOnly
                  icon="chevron-down"
                  aria-label={`Open files in group ${String(input.index + 1)}`}
                  title="Open files"
                  disabled={group.tabs.length === 0}
                />
              }
            />
            <MenuContent align="end">
              {group.tabs.map((file) => (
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
        )}
        {!input.main && (
          <Button
            size="sm"
            iconOnly
            icon="split-right"
            aria-label="Split Editor Right"
            title={`Split Editor Right (${nyte.platform === "darwin" ? "⌘\\" : "Ctrl+\\"})`}
            disabled={group.active === undefined}
            onClick={() => fileActions.split(input.viewKey, "after", group.active?.id)}
          />
        )}
        {input.many && (
          <Button
            size="sm"
            iconOnly
            icon="x"
            aria-label="Close Group"
            onClick={() => input.onCloseGroup(group.id)}
          />
        )}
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
