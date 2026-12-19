import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { Row } from "@nyte-ai/ui/row";
import { Tooltip, TooltipTrigger, TooltipContent } from "@nyte-ai/ui/tooltip";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { editorSettings, useEditorSetting } from "./editor-settings.ts";
import { fileActions } from "./file-store.ts";
import type { FileTab } from "./file-store.ts";
import type { OutlineSymbol } from "./outline.ts";
import { SymbolKindGlyph } from "@nyte-ai/ui/editor/symbol-kind";

/**
 * The collapsible outline under the explorer: the symbols of the open file, indented by depth.
 * Clicking a symbol moves the editor to its line. The open state is the shared outline setting.
 */
export function FileOutline({
  viewKey,
  file,
  symbols,
}: {
  readonly viewKey: WorkbenchViewKey;
  readonly file: FileTab | undefined;
  readonly symbols: readonly OutlineSymbol[];
}): ReactElement {
  const open = useEditorSetting(editorSettings.outline);
  const path = file?.displayPath;

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={editorSettings.outline.set}
      {...props(styles.root, open && styles.open)}
    >
      <Tooltip>
        <TooltipTrigger render={<Collapsible.Trigger xstyle={styles.trigger} />}>
          <Collapsible.Chevron />
          Outline
          {path !== undefined && (
            <span {...props(truncate, styles.filename)}>
              {path.slice(path.lastIndexOf("/") + 1)}
            </span>
          )}
        </TooltipTrigger>
        {path !== undefined && <TooltipContent>{path}</TooltipContent>}
      </Tooltip>
      <Collapsible.Panel xstyle={styles.panel}>
        {file === undefined || symbols.length === 0 ? (
          <p {...props(styles.empty)}>
            {file === undefined ? "Open a file to see its outline" : "No symbols"}
          </p>
        ) : (
          <ul aria-label="Outline" {...props(styles.list)}>
            {symbols.map((symbol, index) => (
              <OutlineRow
                key={`${String(symbol.line)}:${symbol.name}`}
                viewKey={viewKey}
                path={file.path}
                symbol={symbol}
                position={index + 1}
                count={symbols.length}
              />
            ))}
          </ul>
        )}
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

function OutlineRow({
  viewKey,
  path,
  symbol: { name, kind, line, depth },
  position,
  count,
}: {
  readonly viewKey: WorkbenchViewKey;
  readonly path: string;
  readonly symbol: OutlineSymbol;
  readonly position: number;
  readonly count: number;
}): ReactElement {
  return (
    <li aria-setsize={count} aria-posinset={position}>
      <Row interactive xstyle={styles.row(depth)}>
        <Row.Primary
          aria-label={`${name}, ${kind}, line ${String(line)}`}
          onClick={() => fileActions.open(viewKey, { path, target: { kind: "position", line } })}
        >
          <Row.Leading>
            <SymbolKindGlyph kind={kind} />
          </Row.Leading>
          <Row.Label>{name}</Row.Label>
          <Row.Meta>{line}</Row.Meta>
        </Row.Primary>
      </Row>
    </li>
  );
}

const styles = create({
  root: { display: "flex", flexDirection: "column", flexShrink: 0, minHeight: 0 },
  open: { flexBasis: "34%" },
  trigger: {
    flexShrink: 0,
    paddingInline: space.s2_5,
    color: role.contentSecondary,
    fontWeight: type.weightMedium,
  },
  filename: {
    marginInlineStart: "auto",
    color: role.contentTertiary,
    fontWeight: type.weightRegular,
    minWidth: 0,
  },
  panel: { flex: 1, minHeight: 0, overflowY: "auto" },
  list: { margin: 0, padding: space.s1, listStyle: "none" },
  row: (depth: number) => ({
    paddingInlineStart: `calc(${space.s2} + ${String(Math.min(depth, 6) * 12)}px)`,
  }),
  empty: {
    margin: 0,
    paddingInline: space.s2_5,
    paddingBlock: space.s2,
    color: role.contentTertiary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
  },
});
