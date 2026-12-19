import { CodeView } from "@nyte-ai/ui/diffs/react";
import type { CodeViewItem } from "@nyte-ai/ui/diffs/react";
import { create, props } from "@stylexjs/stylex";
import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import { Button } from "@nyte-ai/ui/button";
import { Kbd } from "@nyte-ai/ui/kbd";
import { Loader } from "@nyte-ai/ui/loader";
import { Menu, MenuContent, MenuGroup, MenuGroupLabel, MenuItem } from "@nyte-ai/ui/menu";
import { Popover } from "@nyte-ai/ui/popover";
import {
  CaretMessage,
  EditorPopup,
  EditorPopupSection,
  EditorPopupSignature,
} from "@nyte-ai/ui/editor/popup";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { PIERRE_EDITOR_HIGHLIGHTER_OPTIONS } from "@nyte-ai/ui/worker-pool";
import { CodeText } from "@nyte-ai/ui/markdown";
import { Prose } from "../shared/prose.tsx";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { CodeActionsMenu } from "./code-actions-menu.tsx";
import type { Landing } from "./declaration.ts";
import { readTextFile } from "./file-reads.ts";
import type { LanguageApi } from "./language-api.ts";
import type { CodeAction, TextPosition } from "./language-types.ts";
import { RenameField } from "./rename-field.tsx";

type ThemePreference = "light" | "dark";

/** Where the popups read the files a declaration lands in. */
interface LandingFiles {
  readonly connection: Connection;
  readonly view: WorkbenchViewKey;
}

export type DeclarationPopup =
  | {
      readonly kind: "choose";
      readonly anchor: DOMRect;
      readonly title: string;
      readonly landings: readonly Landing[];
    }
  | {
      readonly kind: "peek";
      readonly anchor: DOMRect;
      readonly name: string;
      readonly landings: readonly Landing[];
      readonly index: number;
    }
  | {
      readonly kind: "hint";
      readonly anchor: DOMRect;
      readonly message: string;
      readonly detail?: string;
      readonly busy: boolean;
    }
  | {
      readonly kind: "hover";
      readonly anchor: DOMRect;
      readonly markdown: string;
      readonly position: TextPosition;
      readonly pinned: boolean;
    }
  | {
      readonly kind: "rename";
      readonly anchor: DOMRect;
      readonly position: TextPosition;
      readonly name: string;
      readonly revision: number;
      readonly busy: boolean;
    }
  | {
      readonly kind: "actions";
      readonly anchor: DOMRect;
      readonly actions: readonly CodeAction[];
      readonly revision: number;
      readonly running: CodeAction | undefined;
    };

const PEEK_LINES = 18;

const styles = create({
  chooser: { maxWidth: "min(640px, var(--available-width))" },
  snippet: {
    fontFamily: type.fontMono,
    whiteSpace: "pre",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  peek: {
    display: "flex",
    flexDirection: "column",
    width: "min(640px, var(--available-width))",
    padding: 0,
    overflow: "hidden",
  },
  peekHeader: {
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    minWidth: 0,
    paddingBlock: space.s1,
    paddingInlineStart: space.s2_5,
    paddingInlineEnd: space.s1,
  },
  peekName: {
    flexShrink: 0,
    fontFamily: type.fontMono,
    color: role.contentPrimary,
  },
  peekWhere: {
    flex: 1,
    minWidth: 0,
    color: role.contentTertiary,
    direction: "rtl",
    textAlign: "start",
  },
  peekCount: { flexShrink: 0, color: role.contentTertiary, fontVariantNumeric: "tabular-nums" },
  peekBody: (lines: number) => ({
    "--diffs-min-number-column-width": "initial",
    height: `calc(${type.leadingCode} * ${String(lines)} + ${space.s2} * 2)`,
    overflow: "auto",
    borderRadius: radius.control,
    marginInline: space.s1,
    marginBlockEnd: space.s1,
    backgroundColor: role.bgMutedTranslucent,
  }),
  peekLoading: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    minHeight: `calc(${type.leadingCode} * 4)`,
  },
});

/**
 * Shows the editor popup that a language action opened at the caret: a list of places to pick, a
 * peek at a declaration, a short hint, hover documentation, a rename field or the code actions
 * menu. Renders nothing when `popup` is undefined.
 */
export function DeclarationPopups({
  popup,
  api,
  theme,
  mac,
  onPick,
  onPeek,
  onClose,
  onHover,
  onRename,
  onAction,
  folder,
  files,
}: {
  readonly popup: DeclarationPopup | undefined;
  readonly api: LanguageApi | undefined;
  readonly theme: ThemePreference;
  readonly mac: boolean;
  readonly onPick: (landing: Landing) => void;
  readonly onPeek: (index: number) => void;
  readonly onClose: () => void;
  readonly onHover: { readonly enter: () => void; readonly leave: () => void };
  readonly onRename: { readonly submit: (name: string) => void; readonly cancel: () => void };
  readonly onAction: { readonly pick: (action: CodeAction) => void; readonly close: () => void };
  /** The folder the file is in. */
  readonly folder: { readonly path: string } | undefined;
  readonly files: LandingFiles;
}): ReactElement | null {
  if (popup === undefined) return null;
  const anchor = { getBoundingClientRect: () => popup.anchor };
  const root = folder?.path;

  switch (popup.kind) {
    case "choose":
      return (
        <Chooser
          title={popup.title}
          anchor={anchor}
          landings={popup.landings}
          root={root}
          files={files}
          onPick={onPick}
          onClose={onClose}
        />
      );
    case "peek":
      return (
        <Peek
          popup={popup}
          anchor={anchor}
          api={api}
          root={root}
          files={files}
          theme={theme}
          mac={mac}
          onPick={onPick}
          onPeek={onPeek}
          onClose={onClose}
        />
      );
    case "hint":
      return (
        <CaretMessage
          anchor={anchor}
          message={popup.message}
          detail={popup.detail}
          busy={popup.busy}
          onClose={onClose}
        />
      );
    case "hover": {
      const parts = splitSignature(popup.markdown);

      return (
        <EditorPopup
          anchor={anchor}
          label="Documentation"
          onClose={onClose}
          onPointerEnter={onHover.enter}
          onPointerLeave={onHover.leave}
        >
          {parts.signature !== undefined && (
            <EditorPopupSignature>
              <CodeText code={parts.signature.code} language={parts.signature.lang} />
            </EditorPopupSignature>
          )}
          {parts.body !== "" && (
            <EditorPopupSection>
              <Prose markdown={parts.body} />
            </EditorPopupSection>
          )}
        </EditorPopup>
      );
    }
    case "rename":
      return (
        <RenameField
          anchor={anchor}
          name={popup.name}
          busy={popup.busy}
          onRename={onRename.submit}
          onCancel={onRename.cancel}
          onClose={onClose}
        />
      );
    case "actions":
      return (
        <CodeActionsMenu
          anchor={anchor}
          actions={popup.actions}
          running={popup.running}
          onPick={onAction.pick}
          onClose={onAction.close}
        />
      );
    default: {
      const exhaustive: never = popup;

      return exhaustive;
    }
  }
}

function Chooser({
  title,
  anchor,
  landings,
  root,
  files,
  onPick,
  onClose,
}: {
  readonly title: string;
  readonly anchor: { readonly getBoundingClientRect: () => DOMRect };
  readonly landings: readonly Landing[];
  readonly root: string | undefined;
  readonly files: LandingFiles;
  readonly onPick: (landing: Landing) => void;
  readonly onClose: () => void;
}): ReactElement {
  const lines = useLandingLines(files, landings);

  return (
    <Menu open onOpenChange={(open) => !open && onClose()}>
      <MenuContent anchor={anchor} align="start" sideOffset={4} xstyle={styles.chooser}>
        <MenuGroup>
          <MenuGroupLabel>{title}</MenuGroupLabel>
          {landings.map((landing) => {
            const snippet = lines.data?.get(landing.path)?.[landing.range.start.line]?.trim();
            const where = shortPath(landing.path, root);

            const shared =
              snippet === undefined ||
              landings.some(
                (other) =>
                  other !== landing &&
                  lines.data?.get(other.path)?.[other.range.start.line]?.trim() === snippet,
              );

            return (
              <MenuItem
                key={`${landing.path}:${String(landing.range.start.line)}:${String(landing.range.start.utf16Column)}`}
                layout="plain"
                meta={
                  shared
                    ? where.slice(0, Math.max(0, where.lastIndexOf("/")))
                    : `${where}:${String(landing.range.start.line + 1)}`
                }
                onClick={() => onPick(landing)}
              >
                <span {...props(styles.snippet)}>
                  {shared
                    ? `${fileName(landing.path)}:${String(landing.range.start.line + 1)}`
                    : snippet}
                </span>
              </MenuItem>
            );
          })}
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}

function Peek({
  popup,
  anchor,
  api,
  root,
  files,
  theme,
  mac,
  onPick,
  onPeek,
  onClose,
}: {
  readonly popup: Extract<DeclarationPopup, { readonly kind: "peek" }>;
  readonly anchor: { readonly getBoundingClientRect: () => DOMRect };
  readonly api: LanguageApi | undefined;
  readonly root: string | undefined;
  readonly files: LandingFiles;
  readonly theme: ThemePreference;
  readonly mac: boolean;
  readonly onPick: (landing: Landing) => void;
  readonly onPeek: (index: number) => void;
  readonly onClose: () => void;
}): ReactElement {
  const landing = popup.landings[popup.index] ?? popup.landings[0];
  const count = popup.landings.length;
  const lines = useLandingLines(files, popup.landings);
  const extent = useDeclarationExtent(api, root, landing);

  const file = landing === undefined ? undefined : lines.data?.get(landing.path);
  const start = landing?.range.start.line ?? 0;
  const end = extent.data ?? start + PEEK_LINES - 1;
  const snippet = file?.slice(start, end + 1);

  const edit = (): void => {
    if (landing !== undefined) onPick(landing);
  };

  const step = (delta: 1 | -1): void => onPeek((popup.index + delta + count) % count);

  return (
    <Popover.Root open modal={false} onOpenChange={(open) => !open && onClose()}>
      <Popover.Portal>
        <Popover.Positioner anchor={anchor} side="bottom" align="start" sideOffset={4}>
          <Popover.Popup
            aria-label={`Definition of ${popup.name}`}
            xstyle={styles.peek}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === "F4") {
                event.preventDefault();
                edit();
              }

              if (count > 1 && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
                event.preventDefault();
                step(event.key === "ArrowLeft" ? -1 : 1);
              }
            }}
          >
            <div {...props(text.sm, styles.peekHeader)}>
              <span {...props(styles.peekName)}>{popup.name}</span>
              <span {...props(truncate, styles.peekWhere)}>
                <bdi>
                  {landing === undefined
                    ? ""
                    : `${shortPath(landing.path, root)}:${String(landing.range.start.line + 1)}`}
                </bdi>
              </span>
              {count > 1 && (
                <>
                  <Button
                    size="2xs"
                    iconOnly
                    icon="arrow-left"
                    aria-label="Previous definition"
                    onClick={() => step(-1)}
                  />
                  <span {...props(styles.peekCount)}>
                    {popup.index + 1}/{count}
                  </span>
                  <Button
                    size="2xs"
                    iconOnly
                    icon="arrow-right"
                    aria-label="Next definition"
                    onClick={() => step(1)}
                  />
                </>
              )}
              <Button size="2xs" variant="ghost" onClick={edit}>
                Edit Source <Kbd keys={[mac ? "↩" : "Enter"]} />
              </Button>
            </div>
            {snippet === undefined || landing === undefined ? (
              <div {...props(styles.peekLoading)}>
                <Loader />
              </div>
            ) : (
              <div {...props(styles.peekBody(Math.min(snippet.length, PEEK_LINES)))}>
                <CodeView
                  key={`${landing.path}:${String(start)}:${String(snippet.length)}`}
                  initialItems={peekItems(landing.path, snippet.join("\n"))}
                  options={{
                    ...PIERRE_EDITOR_HIGHLIGHTER_OPTIONS,
                    themeType: theme,
                    disableFileHeader: true,
                    disableLineNumbers: true,
                    overflow: "scroll",
                    unsafeCSS: ":host { color-scheme: inherit; --diffs-bg: transparent; }",
                  }}
                />
              </div>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function splitSignature(markdown: string): {
  readonly signature: { readonly code: string; readonly lang: string } | undefined;
  readonly body: string;
} {
  const fence = /^\s*```([^\n`]*)\n([\s\S]*?)\n```[ \t]*(?:\n|$)/u.exec(markdown);

  if (fence === null) return { signature: undefined, body: markdown.trim() };
  const rest = markdown
    .slice(fence[0].length)
    .replace(/^\s*(?:-{3,}|\*{3,}|_{3,})[ \t]*(?:\n|$)/u, "");

  return { signature: { lang: fence[1] ?? "", code: fence[2] ?? "" }, body: rest.trim() };
}

function peekItems(path: string, contents: string): readonly CodeViewItem<undefined>[] {
  return [
    {
      id: `peek:${path}`,
      type: "file",
      file: { name: fileName(path), contents, cacheKey: `peek:${path}:${contents.length}` },
    },
  ];
}

async function declarationExtent(api: LanguageApi, landing: Landing): Promise<number> {
  const start = landing.range.start;
  const symbols = await api.symbols({ path: landing.path }).catch(() => []);

  const found = symbols.find(
    (symbol) =>
      symbol.selection.start.line === start.line &&
      symbol.selection.start.utf16Column <= start.utf16Column &&
      start.utf16Column <= symbol.selection.end.utf16Column,
  );

  const last = found?.range.end.line ?? start.line + PEEK_LINES - 1;
  const first = found?.range.start.line ?? start.line;

  return Math.min(last, Math.max(first, start.line) + PEEK_LINES * 3);
}

function useDeclarationExtent(
  api: LanguageApi | undefined,
  root: string | undefined,
  landing: Landing | undefined,
): { readonly data: number | undefined } {
  const key =
    landing === undefined ? undefined : `${landing.path}:${String(landing.range.start.line)}`;

  const [found, setFound] = useState<{ readonly key: string; readonly end: number }>();

  // oxlint-disable-next-line nyte-code/no-direct-effect -- asks the language server how far the shown declaration runs
  useEffect(() => {
    if (key === undefined || landing === undefined || api === undefined) return undefined;

    if (root === undefined || !landing.path.startsWith(`${root}/`)) return undefined;
    let current = true;

    void declarationExtent(api, landing).then((end) => {
      if (current) setFound({ key, end });
    });

    return () => {
      current = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the key names the landing
  }, [api, key, root]);

  return { data: found?.key === key ? found?.end : undefined };
}

function useLandingLines(
  files: LandingFiles,
  landings: readonly Landing[],
): { readonly data: ReadonlyMap<string, readonly string[]> | undefined } {
  const paths = [...new Set(landings.map((landing) => landing.path))];
  const key = paths.join("\n");

  const [read, setRead] = useState<{
    readonly key: string;
    readonly lines: ReadonlyMap<string, readonly string[]>;
  }>();

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads the files the landings are in to show their lines
  useEffect(() => {
    let current = true;

    void Promise.all(
      key.split("\n").map(async (path) => {
        const document = await readTextFile(files.connection, files.view, path).catch(
          () => undefined,
        );

        return [path, document?.kind === "text" ? document.contents.split("\n") : []] as const;
      }),
    ).then((entries) => {
      if (current) setRead({ key, lines: new Map(entries) });
    });

    return () => {
      current = false;
    };
  }, [files.connection, files.view, key]);

  return { data: read?.key === key ? read.lines : undefined };
}

function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function shortPath(path: string, root: string | undefined): string {
  if (root !== undefined && path.startsWith(`${root}/`)) return path.slice(root.length + 1);
  const module = /\/pkg\/mod\/(.+)$/u.exec(path)?.[1];

  if (module !== undefined) return module;

  return /\/src\/(.+)$/u.exec(path)?.[1] ?? path;
}
