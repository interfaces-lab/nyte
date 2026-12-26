import type { JSX } from "@opentui/solid";
import { createMemo } from "solid-js";
import { useApp } from "../../app/context.tsx";
import { closingLine } from "../../lib/closing-line.ts";

function withoutHalfWrittenHeading(text: string): string {
  const lineStart = text.lastIndexOf("\n") + 1;

  return /^\s{0,3}#{1,6}\s*$/u.test(text.slice(lineStart)) ? text.slice(0, lineStart) : text;
}

export function Markdown(props: {
  readonly id?: string;
  readonly content: string;
  readonly streaming: boolean;
  readonly subtle: boolean;
  readonly suffix?: string | null;
}): JSX.Element {
  const { theme, syntax } = useApp();

  const content = createMemo(() =>
    props.streaming ? withoutHalfWrittenHeading(props.content) : props.content,
  );

  const closing = createMemo(() => (props.suffix ? closingLine(content()) : null));

  return (
    <box id={props.id} flexDirection="column" width="100%">
      <markdown
        content={content()}
        syntaxStyle={props.subtle ? syntax().subtle : syntax().normal}
        fg={props.subtle ? theme().dim : theme().foreground}
        streaming={props.streaming}
        tableOptions={{ selectable: true, cellPaddingX: 1 }}
        inlineHook={
          closing() !== null
            ? (spans, context) =>
                !context.tableCell && context.source.trimEnd().endsWith(closing() ?? "")
                  ? [
                      ...spans,
                      {
                        text: `  ${props.suffix ?? ""}`,
                        fg: context.syntaxStyle.getStyle("punctuation")?.fg,
                        code: false,
                      },
                    ]
                  : spans
            : undefined
        }
      />
    </box>
  );
}
