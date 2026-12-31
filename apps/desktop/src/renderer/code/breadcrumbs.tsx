import { Breadcrumbs as Crumbs } from "@nyte-ai/ui/breadcrumbs";
import { SymbolKindGlyph } from "@nyte-ai/ui/editor/symbol-kind";
import type { SymbolKindName } from "@nyte-ai/ui/editor/symbol-kind";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { control, inset, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import { useEnclosingSymbol } from "./cursors.ts";
import { shortPath } from "../language/lsp.ts";
import { plural } from "./format.ts";

interface BreadcrumbSymbol {
  readonly name: string;
  readonly kind: SymbolKindName;
  readonly line: number;
  readonly endLine: number;
}

interface BreadcrumbsProps {
  readonly path: string;
  readonly files: readonly string[];
  readonly symbols?: readonly BreadcrumbSymbol[];
  readonly cursorSlot?: string | undefined;
  readonly onSelectFile: (path: string) => void;
  readonly onSelectLine?: (line: number) => void;
  /** Actions on the file, at the end of the bar. */
  readonly children?: ReactNode;
}

interface DirectoryEntry {
  readonly path: string;
  readonly label: string;
}

const MAX_MENU_FILES = 200;

/** The files a crumb's menu lists around the one in front, and how many it leaves out. */
export function directoryEntries(
  files: readonly string[],
  directory: string,
  currentPath: string,
): { readonly entries: readonly DirectoryEntry[]; readonly left: number } {
  const prefix = directory === "" ? "" : `${directory}/`;
  const direct: DirectoryEntry[] = [];
  const nested: DirectoryEntry[] = [];

  for (const filePath of files) {
    if (!filePath.startsWith(prefix) || filePath === prefix) continue;
    const relative = filePath.slice(prefix.length);

    if (relative.includes("/")) nested.push({ path: filePath, label: relative });
    else direct.push({ path: filePath, label: relative });
  }

  const chosen = (direct.length > 0 ? direct : nested).toSorted((first, second) =>
    first.label.localeCompare(second.label),
  );
  const current = chosen.findIndex((entry) => entry.path === currentPath);
  const start = Math.max(0, Math.min(current - MAX_MENU_FILES / 2, chosen.length - MAX_MENU_FILES));
  const entries = chosen.slice(start, start + MAX_MENU_FILES);

  return { entries, left: chosen.length - entries.length };
}

export function Breadcrumbs({
  path,
  files,
  symbols = [],
  cursorSlot,
  onSelectFile,
  onSelectLine,
  children,
}: BreadcrumbsProps): ReactElement {
  const outside = path.startsWith("/");
  const segments = (outside ? shortPath(path) : path)
    .split("/")
    .filter((segment) => segment.length > 0);
  const fileName = segments.at(-1) ?? path;
  const folders = segments.slice(0, -1);
  const parentDirectory = folders.join("/");
  const activeIndex = useEnclosingSymbol(cursorSlot, symbols);
  const activeSymbol = activeIndex === undefined ? undefined : symbols[activeIndex];

  return (
    <div {...props(styles.bar, hairline.blockEnd)}>
      <Crumbs size="sm" aria-label="Breadcrumb">
        {folders.map((folder, index) => {
          const directory = folders.slice(0, index + 1).join("/");

          return outside ? (
            <span key={directory} {...props(styles.outside)}>
              {folder}
            </span>
          ) : (
            <FolderCrumb
              key={directory}
              label={folder}
              directory={directory}
              currentPath={path}
              files={files}
              onSelectFile={onSelectFile}
            />
          );
        })}
        {outside ? (
          <span title={path} {...props(styles.outside, styles.symbolLabel)}>
            {fileName}
          </span>
        ) : (
          <FileCrumb
            fileName={fileName}
            path={path}
            directory={parentDirectory}
            files={files}
            onSelectFile={onSelectFile}
          />
        )}
        {activeSymbol !== undefined && (
          <SymbolCrumb
            active={activeSymbol}
            symbols={symbols}
            onSelectLine={(line) => onSelectLine?.(line)}
          />
        )}
      </Crumbs>
      {children !== undefined && <div {...props(styles.actions)}>{children}</div>}
    </div>
  );
}

function FolderCrumb({
  label,
  directory,
  currentPath,
  files,
  onSelectFile,
}: {
  readonly label: string;
  readonly directory: string;
  readonly currentPath: string;
  readonly files: readonly string[];
  readonly onSelectFile: (path: string) => void;
}): ReactElement {
  return (
    <Menu>
      <MenuTrigger render={<Crumbs.Crumb title={directory}>{label}</Crumbs.Crumb>} />
      <MenuContent align="start" xstyle={styles.menu}>
        <DirectoryItems
          files={files}
          directory={directory}
          currentPath={currentPath}
          empty="No files in this folder"
          onSelectFile={onSelectFile}
        />
      </MenuContent>
    </Menu>
  );
}

function DirectoryItems({
  files,
  directory,
  currentPath,
  empty,
  onSelectFile,
}: {
  readonly files: readonly string[];
  readonly directory: string;
  readonly currentPath: string;
  readonly empty: string;
  readonly onSelectFile: (path: string) => void;
}): ReactElement {
  const { entries, left } = directoryEntries(files, directory, currentPath);

  if (entries.length === 0) {
    return (
      <MenuItem disabled layout="plain">
        {empty}
      </MenuItem>
    );
  }

  return (
    <>
      <MenuRadioGroup value={currentPath} onValueChange={(next) => onSelectFile(next)}>
        {entries.map((entry) => (
          <MenuRadioItem
            key={entry.path}
            value={entry.path}
            leading={<FileTypeIcon path={entry.path} />}
            title={entry.path}
          >
            {entry.label}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
      {left > 0 && (
        <MenuItem disabled layout="plain">
          {plural(left, "More File")}
        </MenuItem>
      )}
    </>
  );
}

function FileCrumb({
  fileName,
  path,
  directory,
  files,
  onSelectFile,
}: {
  readonly fileName: string;
  readonly path: string;
  readonly directory: string;
  readonly files: readonly string[];
  readonly onSelectFile: (path: string) => void;
}): ReactElement {
  return (
    <Menu>
      <MenuTrigger
        render={
          <Crumbs.Crumb current title={path} icon={<FileTypeIcon path={path} />}>
            {fileName}
          </Crumbs.Crumb>
        }
      />
      <MenuContent align="start" xstyle={styles.menu}>
        <DirectoryItems
          files={files}
          directory={directory}
          currentPath={path}
          empty="No other files here"
          onSelectFile={onSelectFile}
        />
      </MenuContent>
    </Menu>
  );
}

function SymbolCrumb({
  active,
  symbols,
  onSelectLine,
}: {
  readonly active: BreadcrumbSymbol;
  readonly symbols: readonly BreadcrumbSymbol[];
  readonly onSelectLine: (line: number) => void;
}): ReactElement {
  return (
    <Menu>
      <MenuTrigger
        render={
          <Crumbs.Crumb title={active.name} icon={<SymbolKindGlyph kind={active.kind} />}>
            <span {...props(styles.symbolLabel)}>{active.name}</span>
          </Crumbs.Crumb>
        }
      />
      <MenuContent align="start" xstyle={styles.menu}>
        {symbols.map((symbol, index) => (
          <MenuItem
            key={`${symbol.name}:${String(symbol.line)}:${String(index)}`}
            leading={<SymbolKindGlyph kind={symbol.kind} />}
            meta={String(symbol.line)}
            onClick={() => onSelectLine(symbol.line)}
          >
            {symbol.name}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

const styles = create({
  bar: {
    display: "flex",
    alignItems: "center",
    flexShrink: 0,
    height: control.heightMd,
    minWidth: 0,
    paddingInline: inset.rowInline,
    overflowX: "auto",
    overflowY: "hidden",
  },
  actions: {
    display: "flex",
    flexShrink: 0,
    marginInlineStart: "auto",
    paddingInlineStart: space.s2,
  },
  outside: { paddingInline: space.s1 },
  symbolLabel: { color: role.contentPrimary },
  menu: {
    maxWidth: "min(320px, var(--available-width))",
    maxHeight: "min(320px, var(--available-height))",
  },
});
