import { TextAttributes } from "@opentui/core";
import type { ScrollBoxRenderable } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import type { JSX } from "@opentui/solid";
import { useApp } from "../../app/context.tsx";
import { GLYPHS } from "../../lib/constants.ts";
import { truncateDisplay } from "../../lib/width.ts";

const CHROME_WIDTH = 5;

export function useBodyWidth(): () => number {
  const dimensions = useTerminalDimensions();

  return () => Math.max(1, dimensions().width - CHROME_WIDTH);
}

export function revealRow(box: ScrollBoxRenderable | undefined, index: number): void {
  if (box === undefined) return;
  const height = box.viewport.height;

  if (height <= 0) return;
  const top = box.scrollTop;

  if (index < top) box.scrollTo(index);
  else if (index >= top + height) box.scrollTo(index - height + 1);
}

export function cut(text: string, width: number): string {
  return truncateDisplay(text, width, width <= 1 ? "" : GLYPHS.ellipsis);
}

/** A dim line in a dialog: what it is waiting for, or why it has nothing. */
export function Note(props: {
  readonly text: string;
  readonly tone?: "dim" | "error";
}): JSX.Element {
  const { theme } = useApp();

  return (
    <text
      height={1}
      wrapMode="none"
      selectable={false}
      flexShrink={0}
      fg={props.tone === "error" ? theme().error : theme().dim}
    >
      {props.text}
    </text>
  );
}

/** The frame every dialog draws in: a title, its body, and the keys it takes. */
export function Panel(props: {
  readonly id?: string;
  readonly title: string;
  readonly hints: string;
  readonly children: JSX.Element;
}): JSX.Element {
  const { theme } = useApp();
  const width = useBodyWidth();

  return (
    <box
      id={props.id}
      flexDirection="column"
      flexShrink={0}
      minHeight={0}
      overflow="hidden"
      marginLeft={1}
      marginRight={1}
      paddingLeft={2}
      paddingRight={1}
      paddingTop={1}
      paddingBottom={1}
    >
      <text
        fg={theme().accent}
        attributes={TextAttributes.BOLD}
        height={1}
        wrapMode="none"
        selectable={false}
        flexShrink={0}
      >
        {cut(props.title, width())}
      </text>
      {props.children}
      <text fg={theme().dim} wrapMode="none" height={1} selectable={false} flexShrink={0}>
        {props.hints}
      </text>
    </box>
  );
}

/** One choice in a dialog's list, marked when it is the one Enter takes. */
export function ChoiceRow(props: {
  readonly label: string;
  readonly selected: boolean;
}): JSX.Element {
  const { theme } = useApp();
  const width = useBodyWidth();
  const foreground = (): string =>
    props.selected ? theme().selectionForeground : theme().foreground;

  return (
    <text
      height={1}
      width="100%"
      wrapMode="none"
      selectable={false}
      flexShrink={0}
      bg={props.selected ? theme().selectionBackground : undefined}
    >
      <span style={{ fg: foreground() }}>{props.selected ? `${GLYPHS.prompt} ` : "  "}</span>
      <span
        style={{
          fg: foreground(),
          attributes: props.selected ? TextAttributes.BOLD : TextAttributes.NONE,
        }}
      >
        {cut(props.label, width() - 2)}
      </span>
    </text>
  );
}
