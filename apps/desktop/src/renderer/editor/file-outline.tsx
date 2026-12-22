import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { Row } from "@nyte-ai/ui/row";
import { VirtualList } from "@nyte-ai/ui/virtual-list";
import { Tooltip, TooltipTrigger, TooltipContent } from "@nyte-ai/ui/tooltip";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { editorSettings, useEditorSetting } from "../lib/editor-settings.ts";
import { fileActions } from "./file-store.ts";
import type { FileTab } from "./file-store.ts";
import type { DocumentSession } from "../editing/document-session.ts";
import { useSymbols } from "./open-documents.ts";
import type { OutlineSymbol } from "./outline.ts";
import { SymbolKindGlyph } from "@nyte-ai/ui/editor/symbol-kind";

export function FileOutline({
  viewKey,
  file,
  document,
}: {
  readonly viewKey: WorkbenchViewKey;
  readonly file: FileTab | undefined;
  readonly document: DocumentSession | undefined;
}): ReactElement {
  const open = useEditorSetting(editorSettings.outline);
  const symbols = useSymbols(file?.path, document, open);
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
          <VirtualList
            aria-label="Outline"
            xstyle={styles.list}
            items={symbols}
            getItemKey={(symbol, index) => `${symbol.name}:${String(symbol.line)}:${String(index)}`}
            renderItem={(symbol) => (
              <OutlineRow viewKey={viewKey} path={file.path} symbol={symbol} />
            )}
          />
        )}
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

function OutlineRow({
  viewKey,
  path,
  symbol: { name, kind, line, depth },
}: {
  readonly viewKey: WorkbenchViewKey;
  readonly path: string;
  readonly symbol: OutlineSymbol;
}): ReactElement {
  return (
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
  panel: { display: "flex", flexDirection: "column", flex: 1, minHeight: 0 },
  list: { flex: 1, minHeight: 0, padding: space.s1 },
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
