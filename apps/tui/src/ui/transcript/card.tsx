import type { JSX } from "@opentui/solid";
import { Index, Match, Show, Switch } from "solid-js";
import type { Accessor } from "solid-js";
import { useApp } from "../../app/context.tsx";
import type { CardBody, HeadingChunk, ToolCardModel } from "../../lib/tool-card.ts";
import { DiffView } from "./diff.tsx";

type TextBody = Extract<CardBody, { readonly kind: "text" }>;

type DiffBody = Extract<CardBody, { readonly kind: "diff" }>;

function Chunk(props: { readonly chunk: HeadingChunk }): JSX.Element {
  const { theme } = useApp();

  return <span style={{ fg: theme()[props.chunk.role] }}>{props.chunk.text}</span>;
}

/** A tool call's card: its heading, then its output or its diff on the code background. */
export function CardView(props: {
  readonly id: string;
  readonly card: ToolCardModel;
}): JSX.Element {
  const { theme, syntax } = useApp();

  return (
    <box id={props.id} flexDirection="column" width="100%">
      <text wrapMode="none" truncate>
        <Index each={props.card.heading}>{(chunk) => <Chunk chunk={chunk()} />}</Index>
      </text>
      <Switch>
        <Match when={props.card.body.kind === "text" ? props.card.body : undefined}>
          {(body: Accessor<TextBody>) => (
            <box paddingLeft={2} width="100%" backgroundColor={theme().codeBackground}>
              <code
                content={body().text}
                filetype={body().filetype}
                syntaxStyle={syntax().normal}
                conceal={false}
                fg={body().role === "error" ? theme().error : theme().dim}
                bg={theme().codeBackground}
                wrapMode="none"
                truncate
                selectionBg={theme().selectionBackground}
                selectionFg={theme().selectionForeground}
                width="100%"
              />
            </box>
          )}
        </Match>
        <Match when={props.card.body.kind === "diff" ? props.card.body : undefined}>
          {(body: Accessor<DiffBody>) => (
            <box flexDirection="column" width="100%" backgroundColor={theme().codeBackground}>
              <DiffView diff={body().diff} />
              <Show when={body().more}>
                {(more: Accessor<string>) => (
                  <box paddingLeft={2} width="100%">
                    <text fg={theme().dim} wrapMode="none" selectable={false}>
                      {more()}
                    </text>
                  </box>
                )}
              </Show>
            </box>
          )}
        </Match>
      </Switch>
    </box>
  );
}
