import { Fragment, useState } from "react";
import { Pressable, Text } from "react-native";
import { css, html } from "react-strict-dom";
import { Button } from "../ui/button.tsx";
import {
  cards,
  opacities,
  radii,
  sizes,
  space,
  textStyles,
  tokens,
  typeScale,
  useTheme,
} from "../ui/theme.ts";
import { textRuns } from "./link-targets.ts";
import { useOpenWebLink } from "./reply-links.tsx";
import { Text as NdsText } from "@nyte-ai/ui/text";

const OUTPUT_LINES = 40;

const BLOCK_CHARACTERS = 4000;

const OVERLONG_BLOCK = new RegExp(String.raw`[\s\S]{1,${String(BLOCK_CHARACTERS)}}`, "gu");

type OutputReach = "line" | "block" | "whole";

/**
 * A tool's output, folded to one line with Show output. Opened, it shows one block of 40 lines,
 * the last one while the tool still runs, then all of it on request.
 */
export function ToolOutput({
  command,
  text,
  tail,
}: {
  /** The full command a shell call ran, shown above its output once it opens. */
  command: string | undefined;
  text: string;
  tail: boolean;
}) {
  const theme = useTheme();
  const openWebLink = useOpenWebLink();
  const [reach, setReach] = useState<OutputReach>("line");
  const lines = text.split("\n");

  if (reach === "line") {
    const line = (tail ? lines.findLast(nonBlank) : lines.find(nonBlank)) ?? "";

    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${line}. Show output`}
        onPress={() => setReach("block")}
      >
        {({ pressed }) => (
          <html.div style={[styles.folded, pressed && styles.pressed]}>
            <html.span style={[textStyles.code, styles.firstLine]}>{line}</html.span>
            <NdsText size="base" tone="info" tabular>
              Show output
            </NdsText>
          </html.div>
        )}
      </Pressable>
    );
  }

  const blocks = outputBlocks(lines);
  const cut = reach === "block" && blocks.length > 1;
  const edge = tail ? blocks.slice(-1) : blocks.slice(0, 1);
  const shown = cut ? edge : blocks;
  const textStyle = { ...typeScale.code, fontWeight: "400" as const, color: theme.label };

  return (
    <html.div style={styles.output}>
      {command === undefined ? null : (
        <Text selectable style={{ ...textStyle, color: theme.secondaryLabel }}>
          {`$ ${command}`}
        </Text>
      )}
      {shown.map((block, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- the blocks of one tool's output are fixed, known by their place
        <Text key={index} selectable style={textStyle}>
          {textRuns(block).map((run, part) => (
            // oxlint-disable-next-line react/no-array-index-key -- the runs of one block are fixed, known by their place
            <Fragment key={part}>
              {run.kind === "text" ? (
                run.text
              ) : (
                <Text
                  accessibilityRole="link"
                  style={{ color: theme.link }}
                  onPress={() => void openWebLink(run.url)}
                >
                  {run.url}
                </Text>
              )}
            </Fragment>
          ))}
        </Text>
      ))}
      {cut ? (
        <html.div style={styles.more}>
          <Button
            label={`Show all ${String(lines.length)} lines`}
            variant="secondary"
            size="small"
            onPress={() => setReach("whole")}
          />
        </html.div>
      ) : null}
    </html.div>
  );
}

function nonBlank(line: string): boolean {
  return line.trim() !== "";
}

function outputBlocks(lines: readonly string[]): string[] {
  return Array.from({ length: Math.ceil(lines.length / OUTPUT_LINES) }, (_, index) =>
    lines.slice(index * OUTPUT_LINES, (index + 1) * OUTPUT_LINES).join("\n"),
  ).flatMap((block) =>
    block.length <= BLOCK_CHARACTERS ? [block] : (block.match(OVERLONG_BLOCK) ?? []),
  );
}

const styles = css.create({
  folded: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    height: sizes.target,
    paddingInline: space.slot,
    borderRadius: radii.code,
    borderCurve: "continuous",
    backgroundColor: tokens.opaqueCard,
  },
  pressed: { opacity: opacities.pressed },
  firstLine: { flexGrow: 1, flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
  output: {
    display: "flex",
    flexDirection: "column",
    paddingBlock: cards.insetBlock,
    paddingInline: space.slot,
    borderRadius: radii.code,
    borderCurve: "continuous",
    backgroundColor: tokens.opaqueCard,
    overflow: "hidden",
  },
  more: { display: "flex", flexDirection: "row", paddingTop: space.control },
});
