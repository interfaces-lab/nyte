import { useTerminalDimensions } from "@opentui/solid";
import type { JSX } from "@opentui/solid";
import { createMemo, createSignal, For, Show } from "solid-js";
import type { Accessor } from "solid-js";
import { useApp } from "../../app/context.tsx";
import { GLYPHS } from "../../lib/constants.ts";
import { displayWidth } from "../../lib/width.ts";
import type { QueueRow } from "../../model/screen.ts";

const MAX_ROW_SHARE = 0.3;

const MIN_TEXT_COLUMNS = 12;

const FIXED_COLUMNS = 2 + 3 + 1;

const GAP_COLUMNS = 2;

function Line(props: { readonly row: QueueRow; readonly hint: string | null }): JSX.Element {
  const app = useApp();
  const { theme } = app;
  const dimensions = useTerminalDimensions();
  const [hovered, setHovered] = createSignal(false);
  const tone = () => (props.row.place === "held" ? theme().dim : theme().warning);

  const fits = (right: string): boolean =>
    dimensions().width - FIXED_COLUMNS - GAP_COLUMNS - displayWidth(right) >= MIN_TEXT_COLUMNS;

  const label = () => (fits(props.row.place) ? props.row.place : null);

  const hint = () =>
    props.hint !== null && fits(`${props.row.place} · ${props.hint}`) ? props.hint : null;

  return (
    <box
      flexDirection="row"
      height={1}
      flexShrink={0}
      backgroundColor={hovered() ? theme().hover : theme().terminal}
      onMouseOver={() => setHovered(true)}
      onMouseOut={() => setHovered(false)}
      onMouseUp={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        app.dispatch({ kind: "open", dialog: "inbox" });
      }}
    >
      <text fg={tone()} flexShrink={0} wrapMode="none" selectable={false}>
        {` ${GLYPHS.queue} `}
      </text>
      <text
        fg={theme().user}
        flexGrow={1}
        flexShrink={1}
        minWidth={0}
        wrapMode="none"
        truncate
        selectable={false}
      >
        {props.row.text}
      </text>
      <text flexShrink={0} wrapMode="none" selectable={false}>
        <Show when={label()}>
          {(shown: Accessor<string>) => (
            <>
              <span style={{ fg: theme().muted }}>{"  "}</span>
              <span style={{ fg: tone() }}>{shown()}</span>
            </>
          )}
        </Show>
        <Show when={hint()}>
          {(shown: Accessor<string>) => (
            <>
              <span style={{ fg: theme().muted }}>{" · "}</span>
              <span style={{ fg: theme().dim }}>{shown()}</span>
            </>
          )}
        </Show>
        <span style={{ fg: theme().muted }}> </span>
      </text>
    </box>
  );
}

/** The messages waiting under the transcript. A click opens the inbox; the server can't reorder them. */
export function QueueRows(): JSX.Element {
  const { screen } = useApp();
  const dimensions = useTerminalDimensions();

  const limit = () => Math.max(1, Math.floor(dimensions().height * MAX_ROW_SHARE));
  const rows = createMemo(() => screen().queue.slice(0, limit()));
  const hidden = () => screen().queue.length - rows().length + screen().moreWaiting;

  return (
    <box
      id="pending-rows"
      flexDirection="column"
      flexShrink={0}
      marginLeft={1}
      marginRight={1}
      visible={rows().length > 0}
    >
      <For each={rows()}>
        {(row, index) => (
          <Line
            row={row}
            hint={
              index() < rows().length - 1
                ? null
                : `${hidden() > 0 ? `+${String(hidden())} more · ` : ""}ctrl+q pending`
            }
          />
        )}
      </For>
    </box>
  );
}
