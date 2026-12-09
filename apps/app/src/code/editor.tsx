import type { Connection } from "@nyte-ai/sdk/connect";
import { Button } from "@nyte-ai/ui/button";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { Tabs } from "@nyte-ai/ui/tabs";
import { create, props } from "@stylexjs/stylex";
import { useId, useRef, useState } from "react";
import type { ReactElement } from "react";
import { editorTabStyles } from "../editor/editor-tabs.stylex.ts";
import { DocumentView } from "./document.tsx";
import type { CodeSettings } from "./settings/device.ts";
import type { DocumentState, Opened } from "./document.tsx";

const CLEAN: DocumentState = { dirty: false, deleted: false, conflict: false };

/** The open files: their tabs, and each one's editor, kept mounted while hidden so its history stays. */
export function CodeEditor({
  connection,
  folder,
  settings,
  tabs,
  active,
  hidden,
  onActivate,
  onClose,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly settings: CodeSettings;
  readonly hidden: boolean;
  readonly tabs: readonly string[];
  readonly active: string | null;
  readonly onActivate: (path: string) => void;
  readonly onClose: (path: string) => void;
}): ReactElement {
  const [states, setStates] = useState<ReadonlyMap<string, DocumentState>>(new Map());
  const opened = useRef(new Map<string, Opened>());
  const ids = useId();
  const tabId = (path: string): string => `${ids}-tab-${encodeURIComponent(path)}`;
  const panelId = (path: string): string => `${ids}-panel-${encodeURIComponent(path)}`;
  const shown = active === null ? CLEAN : (states.get(active) ?? CLEAN);

  const save = (overwrite: boolean): void => {
    if (active !== null) void opened.current.get(active)?.save(overwrite);
  };

  if (tabs.length === 0) {
    return (
      <p hidden={hidden} {...props(styles.empty)}>
        Open a file from the explorer.
      </p>
    );
  }

  return (
    <div
      hidden={hidden}
      {...props(styles.editor)}
      onKeyDown={(event) => {
        if (event.key !== "s" || !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        save(false);
      }}
    >
      <div data-editor-tabs="" {...props(styles.tabs)}>
        <div {...props(editorTabStyles.row)}>
          <Tabs.Root
            value={active}
            xstyle={editorTabStyles.root}
            onValueChange={(path) => onActivate(String(path))}
          >
            <Tabs.List aria-label="Open files" xstyle={editorTabStyles.tabs}>
              {tabs.map((path) => {
                const state = states.get(path) ?? CLEAN;
                const selected = path === active;

                return (
                  <span
                    key={path}
                    role="presentation"
                    {...props(
                      editorTabStyles.item,
                      selected && [
                        editorTabStyles.selected,
                        editorTabStyles.kept,
                        editorTabStyles.closeShown,
                      ],
                    )}
                  >
                    <Tabs.Tab
                      variant="bare"
                      value={path}
                      id={tabId(path)}
                      aria-controls={panelId(path)}
                      title={path}
                      aria-label={`${path}${state.deleted ? ", deleted" : ""}${state.dirty ? ", unsaved changes" : ""}`}
                      xstyle={editorTabStyles.tab}
                    >
                      <FileTypeIcon path={path} />
                      <span {...props(editorTabStyles.label, state.deleted && styles.deleted)}>
                        {path.split("/").at(-1)}
                      </span>
                      {state.deleted && <span {...props(editorTabStyles.suffix)}>deleted</span>}
                      {state.dirty && (
                        <span
                          aria-hidden="true"
                          {...props(surfaceTheme.yellow, editorTabStyles.dirty)}
                        />
                      )}
                    </Tabs.Tab>
                    <span {...props(editorTabStyles.close)}>
                      <Button
                        size="2xs"
                        variant="ghost"
                        iconOnly
                        icon="x"
                        tabIndex={selected ? 0 : -1}
                        aria-label={`Close ${path}`}
                        onClick={() => onClose(path)}
                      />
                    </span>
                  </span>
                );
              })}
            </Tabs.List>
          </Tabs.Root>
        </div>
      </div>
      {shown.conflict && (
        <div role="alert" {...props(styles.conflict)}>
          <span>The file changed on disk under your unsaved changes.</span>
          <Button size="xs" variant="outline" onClick={() => save(true)}>
            Keep Mine
          </Button>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              if (active !== null) {
                void connection.call("documents.reload", { folder, path: active });
              }
            }}
          >
            Take the File's
          </Button>
        </div>
      )}
      {tabs.map((path) => (
        <div
          key={path}
          id={panelId(path)}
          role="tabpanel"
          aria-labelledby={tabId(path)}
          hidden={path !== active}
          {...props(styles.panel)}
        >
          <DocumentView
            connection={connection}
            folder={folder}
            path={path}
            settings={settings}
            onState={(state) => setStates((before) => new Map(before).set(path, state))}
            onOpened={(document) => opened.current.set(path, document)}
          />
        </div>
      ))}
    </div>
  );
}

const styles = create({
  editor: {
    display: { default: "flex", ":is([hidden])": "none" },
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
  },
  tabs: { display: "flex", flexShrink: 0, minWidth: 0 },
  panel: { display: { default: "flex", ":is([hidden])": "none" }, flex: 1, minHeight: 0 },
  empty: {
    display: { default: "grid", ":is([hidden])": "none" },
    placeItems: "center",
    flex: 1,
    margin: 0,
    color: role.contentTertiary,
    fontSize: type.fontSm,
  },
  deleted: { textDecorationLine: "line-through" },
  conflict: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    paddingBlock: space.s1,
    paddingInline: space.s3,
    color: role.contentSecondary,
    fontSize: type.fontSm,
  },
});
