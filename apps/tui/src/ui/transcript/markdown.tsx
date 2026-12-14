import type { JSX } from "@opentui/solid";
import { createMemo } from "solid-js";
import { useApp } from "../../app/context.tsx";

function withoutHalfWrittenHeading(text: string): string {
  const lineStart = text.lastIndexOf("\n") + 1;

  return /^\s{0,3}#{1,6}\s*$/u.test(text.slice(lineStart)) ? text.slice(0, lineStart) : text;
}

export function Markdown(props: {
  readonly id?: string;
  readonly content: string;
  readonly streaming: boolean;
  readonly subtle: boolean;
  /** Dim text after the last paragraph, on its last line when it fits. */
  readonly suffix?: string | null;
}): JSX.Element {
  const { theme, syntax } = useApp();

  const content = createMemo(() =>
    props.streaming ? withoutHalfWrittenHeading(props.content) : props.content,
  );

  return (
    <box id={props.id} flexDirection="column" width="100%">
      <markdown
        content={content()}
        syntaxStyle={props.subtle ? syntax().subtle : syntax().normal}
        fg={props.subtle ? theme().dim : theme().foreground}
        streaming={props.streaming}
        tableOptions={{ selectable: true, cellPaddingX: 1 }}
        inlineHook={
          props.suffix
            ? (spans, context) =>
                content().trimEnd().endsWith(context.source.trimEnd())
                  ? [
                      ...spans,
                      {
                        text: `  ${props.suffix}`,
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
