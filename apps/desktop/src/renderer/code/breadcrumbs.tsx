import { Button } from "@nyte-ai/ui/button";
import { SymbolKindGlyph } from "@nyte-ai/ui/editor/symbol-kind";
import type { SymbolKindName } from "@nyte-ai/ui/editor/symbol-kind";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { control, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { Fragment } from "react";
import type { ReactElement } from "react";
import { useCursor } from "./cursors.ts";
import { enclosingSymbolIndex } from "./symbols.ts";

export interface BreadcrumbSymbol {
  readonly name: string;
  readonly kind: SymbolKindName;
  readonly line: number;
  readonly endLine: number;
}

export interface BreadcrumbsProps {
  readonly path: string;
  readonly files: readonly string[];
  readonly symbols?: readonly BreadcrumbSymbol[];
  readonly cursorSlot?: string | undefined;
  readonly onSelectFile: (path: string) => void;
  readonly onSelectLine?: (line: number) => void;
}

interface DirectoryEntry {
  readonly path: string;
  readonly label: string;
}

const MAX_MENU_FILES = 80;

function directoryEntries(files: readonly string[], directory: string): readonly DirectoryEntry[] {
  const prefix = directory === "" ? "" : `${directory}/`;
  const direct: DirectoryEntry[] = [];
  const nested: DirectoryEntry[] = [];

  for (const filePath of files) {
    if (!filePath.startsWith(prefix) || filePath === prefix) continue;
    const relative = filePath.slice(prefix.length);

    if (relative.includes("/")) nested.push({ path: filePath, label: relative });
    else direct.push({ path: filePath, label: relative });
  }

  const chosen = direct.length > 0 ? direct : nested;

  return chosen
    .toSorted((first, second) => first.label.localeCompare(second.label))
    .slice(0, MAX_MENU_FILES);
}

export function Breadcrumbs({
  path,
  files,
  symbols = [],
  cursorSlot,
  onSelectFile,
  onSelectLine,
}: BreadcrumbsProps): ReactElement {
  const segments = path.split("/").filter((segment) => segment.length > 0);
  const fileName = segments.at(-1) ?? path;
  const folders = segments.slice(0, -1);
  const parentDirectory = folders.join("/");
  const activeIndex = enclosingSymbolIndex(symbols, useCursor(cursorSlot)?.line);
  const activeSymbol = activeIndex === undefined ? undefined : symbols[activeIndex];

  return (
    <nav aria-label="Breadcrumb" {...props(text.sm, styles.bar, hairline.blockEnd)}>
      {folders.map((folder, index) => {
        const directory = folders.slice(0, index + 1).join("/");

        return (
          <Fragment key={directory}>
            {index > 0 && <Separator />}
            <FolderCrumb
              label={folder}
              directory={directory}
              currentPath={path}
              files={files}
              onSelectFile={onSelectFile}
            />
          </Fragment>
        );
      })}
      {folders.length > 0 && <Separator />}
      <FileCrumb
        fileName={fileName}
        path={path}
        directory={parentDirectory}
        files={files}
        onSelectFile={onSelectFile}
      />
      {activeSymbol !== undefined && (
        <>
          <Separator />
          <SymbolCrumb
            active={activeSymbol}
            symbols={symbols}
            onSelectLine={(line) => onSelectLine?.(line)}
          />
        </>
      )}
    </nav>
  );
}

function Separator(): ReactElement {
  return (
    <span aria-hidden="true" {...props(styles.separator)}>
      <Icon name="chevron-right" size="xs" />
    </span>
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
      <MenuTrigger
        render={
          <Button size="sm" variant="ghost" title={directory} xstyle={styles.crumb}>
            <span {...props(truncate)}>{label}</span>
          </Button>
        }
      />
      <MenuContent align="start" xstyle={styles.menu}>
        <DirectoryItems
          files={files}
          directory={directory}
          currentPath={currentPath}
          empty="No Files in Folder"
          onSelectFile={onSelectFile}
        />
      </MenuContent>
    </Menu>
  );
}

// WARNING: scans the whole file list; render it only inside an open menu.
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
  const entries = directoryEntries(files, directory);

  if (entries.length === 0) {
    return (
      <MenuItem disabled layout="plain">
        {empty}
      </MenuItem>
    );
  }

  return (
    <MenuRadioGroup value={currentPath} onValueChange={(next) => onSelectFile(String(next))}>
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
          <Button size="sm" variant="ghost" title={path} xstyle={styles.crumb}>
            <FileTypeIcon path={path} />
            <span {...props(truncate, styles.fileLabel)}>{fileName}</span>
          </Button>
        }
      />
      <MenuContent align="start" xstyle={styles.menu}>
        <DirectoryItems
          files={files}
          directory={directory}
          currentPath={path}
          empty="No Sibling Files"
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
          <Button size="sm" variant="ghost" title={active.name} xstyle={styles.crumb}>
            <SymbolKindGlyph kind={active.kind} />
            <span {...props(truncate, styles.symbolLabel)}>{active.name}</span>
          </Button>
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
    paddingInline: space.s2,
    gap: space.px,
    overflowX: "auto",
    overflowY: "hidden",
    whiteSpace: "nowrap",
    color: role.contentSecondary,
  },
  crumb: { minWidth: 0 },
  fileLabel: {
    color: role.contentPrimary,
    fontWeight: type.weightMedium,
  },
  symbolLabel: {
    color: role.contentPrimary,
  },
  separator: {
    display: "inline-flex",
    alignItems: "center",
    flexShrink: 0,
    color: role.contentQuaternary,
  },
  menu: {
    maxWidth: "min(320px, var(--available-width))",
    maxHeight: "min(320px, var(--available-height))",
  },
});
