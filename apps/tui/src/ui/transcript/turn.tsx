import type { JSX } from "@opentui/solid";
import { createMemo, For, Match, Show, Switch } from "solid-js";
import type { Accessor } from "solid-js";
import { useApp } from "../../app/context.tsx";
import {
  ACTIVITY_THOUGHT_LABEL,
  GLYPHS,
  RESULT_PREVIEW_LINES,
  RESULT_TAIL_LINES,
} from "../../lib/constants.ts";
import { toolOutputPreview } from "../../lib/tool-card.ts";
import type { Span } from "../../lib/mentions.ts";
import type { Block, TurnModel, TurnStatus } from "../../model/transcript.ts";
import { Column } from "./block.tsx";
import { CardView } from "./card.tsx";
import { Markdown } from "./markdown.tsx";
import { statusLine, TurnStatusRow } from "./status.tsx";

type Of<K extends Block["kind"]> = Extract<Block, { readonly kind: K }>;

const FOLD_LINES = 8;

const FOLDED_LINES = 3;

function UserMessage(props: { readonly block: Of<"user"> }): JSX.Element {
  const { theme } = useApp();
  const lines = createMemo(() => props.block.text.split("\n"));
  const folded = (): boolean => lines().length > FOLD_LINES;

  const pieces = createMemo(() => {
    const text = folded() ? lines().slice(0, FOLDED_LINES).join("\n") : props.block.text;
    const out: { readonly text: string; readonly mention: Span["kind"] | null }[] = [];
    let at = 0;

    for (const span of props.block.mentions.filter((one) => one.to <= text.length)) {
      out.push(
        { text: text.slice(at, span.from), mention: null },
        { text: text.slice(span.from, span.to), mention: span.kind },
      );
      at = span.to;
    }

    return [...out, { text: text.slice(at), mention: null }];
  });

  return (
    <box
      id={`user:${props.block.key}`}
      flexDirection="column"
      width="100%"
      backgroundColor={theme().userBackground}
      paddingLeft={1}
      paddingRight={1}
    >
      <text
        fg={props.block.pending ? theme().dim : theme().foreground}
        wrapMode="word"
        selectionBg={theme().selectionBackground}
        selectionFg={theme().selectionForeground}
      >
        <span style={{ fg: theme().dim }}>{`${GLYPHS.message} `}</span>
        <For each={pieces()}>
          {(piece) =>
            piece.mention === null ? (
              piece.text
            ) : (
              <span
                style={{
                  fg: piece.mention === "skill" ? theme().warning : theme().accent,
                  bg: theme().pasteBackground,
                }}
              >
                {` ${piece.text} `}
              </span>
            )
          }
        </For>
      </text>
      <Show when={folded() || props.block.cut}>
        <box flexDirection="row">
          <text
            fg={theme().pasteForeground}
            bg={theme().pasteBackground}
            wrapMode="none"
            selectable={false}
          >
            {folded()
              ? ` +${String(lines().length - FOLDED_LINES)} lines `
              : " the message goes on "}
          </text>
        </box>
      </Show>
    </box>
  );
}

function Thought(props: {
  readonly block: Of<"thinking">;
  readonly expanded: boolean;
}): JSX.Element {
  const { theme } = useApp();
  const text = createMemo(() =>
    props.block.live
      ? props.block.text
      : toolOutputPreview(props.block.text, props.expanded, {
          kind: "head-tail",
          head: RESULT_PREVIEW_LINES,
          tail: RESULT_TAIL_LINES,
        }),
  );

  return (
    <box id={`thought:${props.block.key}`} flexDirection="column" width="100%">
      <Show when={!props.block.live}>
        <text fg={theme().thinking} wrapMode="none" selectable={false}>
          {`${GLYPHS.diamond}${ACTIVITY_THOUGHT_LABEL}`}
        </text>
      </Show>
      <Markdown content={text()} streaming={props.block.live} subtle />
    </box>
  );
}

function Prose(props: { readonly block: Of<"text">; readonly suffix: string | null }): JSX.Element {
  const { theme } = useApp();

  return (
    <box flexDirection="column" width="100%">
      <Markdown
        id={`text:${props.block.key}`}
        content={props.block.text}
        streaming={props.block.live}
        subtle={false}
        suffix={props.suffix}
      />
      <Show when={props.block.cut}>
        <text fg={theme().dim} selectable={false}>
          {`${GLYPHS.ellipsis} the reply goes on`}
        </text>
      </Show>
    </box>
  );
}

function BlockView(props: {
  readonly block: Block;
  readonly expanded: boolean;
  readonly suffix: string | null;
}): JSX.Element {
  const { theme } = useApp();
  const user = (): Of<"user"> | undefined => {
    const shown = props.block;

    return shown.kind === "user" ? shown : undefined;
  };

  return (
    <Switch>
      <Match when={user()}>
        {(block: Accessor<Of<"user">>) => <UserMessage block={block()} />}
      </Match>
      <Match when={props.block.kind === "thinking" ? props.block : undefined}>
        {(block: Accessor<Of<"thinking">>) => <Thought block={block()} expanded={props.expanded} />}
      </Match>
      <Match when={props.block.kind === "text" ? props.block : undefined}>
        {(block: Accessor<Of<"text">>) => <Prose block={block()} suffix={props.suffix} />}
      </Match>
      <Match when={props.block.kind === "tool" ? props.block : undefined}>
        {(block: Accessor<Of<"tool">>) => (
          <CardView id={`tool:${block().key}`} card={block().card} />
        )}
      </Match>
      <Match when={props.block.kind === "note" ? props.block : undefined}>
        {(block: Accessor<Of<"note">>) => (
          <text fg={theme().dim} wrapMode="none" truncate selectable={false}>
            {block().text}
          </text>
        )}
      </Match>
    </Switch>
  );
}

/** One turn: the message, every step of the work and the answer, and the line saying how it went. */
export function TurnView(props: {
  readonly turn: TurnModel;
  readonly expanded: boolean;
}): JSX.Element {
  const keys = createMemo(() => props.turn.blocks.map((block) => block.key));
  const byKey = createMemo(() => new Map(props.turn.blocks.map((block) => [block.key, block])));
  const { theme } = useApp();
  const worked = (): string | null => {
    const status = props.turn.status;

    return status?.kind === "settled" &&
      status.failure === null &&
      props.turn.blocks.at(-1)?.kind === "text"
      ? statusLine(status, theme(), 0).text
      : null;
  };

  return (
    <Column id={`turn:${props.turn.key}`}>
      <For each={keys()}>
        {(key) => (
          <Show when={byKey().get(key)}>
            {(block: Accessor<Block>) => (
              <BlockView
                block={block()}
                expanded={props.expanded}
                suffix={key === props.turn.blocks.at(-1)?.key ? worked() : null}
              />
            )}
          </Show>
        )}
      </For>
      <Show when={worked() === null ? props.turn.status : null}>
        {(status: Accessor<TurnStatus>) => (
          <TurnStatusRow turn={props.turn.key} status={status()} />
        )}
      </Show>
    </Column>
  );
}
