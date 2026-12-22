import { Button } from "@nyte-ai/ui/button";
import { CodeView } from "@nyte-ai/ui/diffs/react";
import type { EditorPopupAnchor } from "@nyte-ai/ui/editor/popup";
import { Kbd } from "@nyte-ai/ui/kbd";
import { Popover } from "@nyte-ai/ui/popover";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { editorHighlighterOptions } from "../editing/syntax-themes.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { shortPath } from "./lsp.ts";
import type { DefinitionTarget } from "./lsp.ts";

export const PEEK_LINES = 18;

export interface PeekSource {
  readonly target: DefinitionTarget;
  readonly code: string;
}

export function PeekCard({
  anchor,
  name,
  sources,
  onPick,
  onClose,
}: {
  readonly anchor: EditorPopupAnchor;
  readonly name: string;
  readonly sources: readonly [PeekSource, ...PeekSource[]];
  readonly onPick: (target: DefinitionTarget, inSplit: boolean) => void;
  readonly onClose: () => void;
}): ReactElement {
  const [index, setIndex] = useState(0);
  const count = sources.length;
  const { target, code } = sources[index] ?? sources[0];
  const id = `peek:${target.path}:${String(target.line)}`;
  const step = (by: number): void => setIndex((index + by + count) % count);

  return (
    <Popover.Root open modal={false} onOpenChange={(open) => !open && onClose()}>
      <Popover.Portal>
        <Popover.Positioner anchor={anchor} side="bottom" align="start" sideOffset={4}>
          <Popover.Popup
            aria-label={`Definition of ${name}`}
            xstyle={styles.peek}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === "F4") {
                event.preventDefault();
                onPick(target, event.altKey);
              }

              if (count > 1 && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
                event.preventDefault();
                step(event.key === "ArrowLeft" ? -1 : 1);
              }
            }}
          >
            <div {...props(text.sm, styles.header)}>
              <span {...props(styles.name)}>{name}</span>
              <span {...props(truncate, styles.where)}>
                <bdi>{`${shortPath(target.path)}:${String(target.line)}`}</bdi>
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
                  <span {...props(styles.count)}>{`${String(index + 1)}/${String(count)}`}</span>
                  <Button
                    size="2xs"
                    iconOnly
                    icon="arrow-right"
                    aria-label="Next definition"
                    onClick={() => step(1)}
                  />
                </>
              )}
              <Button size="2xs" variant="ghost" onClick={(event) => onPick(target, event.altKey)}>
                Edit Source <Kbd keys={[getShellBridge().platform === "darwin" ? "↩" : "Enter"]} />
              </Button>
            </div>
            <div {...props(styles.body(Math.min(code.split("\n").length, PEEK_LINES)))}>
              <CodeView
                key={id}
                initialItems={[
                  { id, type: "file", file: { name: target.path, contents: code, cacheKey: id } },
                ]}
                options={{
                  ...editorHighlighterOptions(),
                  themeType: "system",
                  disableFileHeader: true,
                  disableLineNumbers: true,
                  overflow: "scroll",
                  unsafeCSS: ":host { color-scheme: inherit; --diffs-bg: transparent; }",
                }}
              />
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

const styles = create({
  peek: {
    display: "flex",
    flexDirection: "column",
    width: "min(640px, var(--available-width))",
    padding: 0,
    overflow: "hidden",
  },
  header: {
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    minWidth: 0,
    paddingBlock: space.s1,
    paddingInlineStart: space.s2_5,
    paddingInlineEnd: space.s1,
  },
  name: { flexShrink: 0, fontFamily: type.fontMono, color: role.contentPrimary },
  where: {
    flex: 1,
    minWidth: 0,
    color: role.contentTertiary,
    direction: "rtl",
    textAlign: "start",
  },
  count: { flexShrink: 0, color: role.contentTertiary, fontVariantNumeric: "tabular-nums" },
  body: (lines: number) => ({
    "--diffs-min-number-column-width": "initial",
    height: `calc(${type.leadingCode} * ${String(lines)} + ${space.s2} * 2)`,
    overflow: "auto",
    borderRadius: radius.control,
    marginInline: space.s1,
    marginBlockEnd: space.s1,
    backgroundColor: role.bgMutedTranslucent,
  }),
});
