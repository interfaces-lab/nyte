import type { ScrollBoxRenderable } from "@opentui/core";
import type { JSX } from "@opentui/solid";
import { createMemo, For, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import type { Accessor } from "solid-js";
import { useApp, useSpinner } from "../app/context.tsx";
import type { ChatsBranch } from "@nyte-ai/sdk/server";
import type { Row } from "../model/chat.ts";
import { shownPath } from "../model/screen.ts";

type Of<K extends Row["kind"]> = Extract<Row, { readonly kind: K }>;

const CLOSED_LINES = 6;

function clipped(text: string): { readonly text: string; readonly more: number } {
  const lines = text.replace(/\n+$/u, "").split("\n");

  if (lines.length <= CLOSED_LINES) return { text: lines.join("\n"), more: 0 };

  return { text: lines.slice(0, CLOSED_LINES).join("\n"), more: lines.length - CLOSED_LINES };
}

function UserRow(props: { readonly row: Of<"user"> }): JSX.Element {
  const { theme } = useApp();

  return (
    <box
      flexDirection="column"
      width="100%"
      flexShrink={0}
      backgroundColor={theme().userBackground}
      paddingLeft={1}
      paddingRight={1}
    >
      <Show when={props.row.from !== null}>
        <text fg={theme().dim} selectable={false}>
          report from a delegated chat
        </text>
      </Show>
      <text fg={theme().user}>{props.row.text}</text>
      <Show when={props.row.cut}>
        <text fg={theme().dim} selectable={false}>
          … the message goes on
        </text>
      </Show>
      <Show when={props.row.branch !== null && props.row.branch.count > 1 && props.row.branch}>
        {(branch: Accessor<ChatsBranch>) => (
          <text fg={theme().dim} selectable={false}>
            {`branch ${String(branch().index)} of ${String(branch().count)}`}
          </text>
        )}
      </Show>
    </box>
  );
}

function ToolRow(props: { readonly row: Of<"tool"> }): JSX.Element {
  const { theme, screen } = useApp();
  const spinner = useSpinner();
  const output = createMemo(() => clipped(props.row.output));

  const mark = (): { readonly glyph: string; readonly color: string } => {
    switch (props.row.state) {
      case "running":
        return { glyph: spinner(), color: theme().running };
      case "ok":
        return { glyph: "●", color: theme().ok };
      case "error":
        return { glyph: "●", color: theme().error };
      case "stopped":
        return { glyph: "■", color: theme().dim };
      case "unknown":
        return { glyph: "?", color: theme().warning };
      default: {
        const _exhaustive: never = props.row.state;

        return _exhaustive;
      }
    }
  };

  return (
    <box flexDirection="column" width="100%" flexShrink={0}>
      <box flexDirection="row" width="100%">
        <text fg={mark().color} selectable={false} flexShrink={0}>{`${mark().glyph} `}</text>
        <text fg={theme().tool}>{props.row.summary}</text>
        <Show when={props.row.state === "unknown" || props.row.state === "stopped"}>
          <text fg={theme().dim} flexShrink={0}>
            {props.row.state === "unknown" ? "  outcome unknown" : "  stopped"}
          </text>
        </Show>
      </box>
      <Show when={output().text !== ""}>
        <box paddingLeft={2} flexDirection="column">
          <text fg={theme().dim}>{output().text}</text>
          <Show when={output().more > 0}>
            <text fg={theme().muted} selectable={false}>
              {`… ${String(output().more)} more ${output().more === 1 ? "line" : "lines"}`}
            </text>
          </Show>
        </box>
      </Show>
      <For each={props.row.edits}>
        {(edit) => (
          <box paddingLeft={2} flexDirection="row">
            <text fg={theme().path}>{shownPath(screen().folder, edit.path)}</text>
            <text fg={theme().diffAdded}>{`  +${String(edit.added)}`}</text>
            <text fg={theme().diffRemoved}>{` −${String(edit.removed)}`}</text>
            <text fg={theme().dim}>{edit.status === "modified" ? "" : `  ${edit.status}`}</text>
          </box>
        )}
      </For>
      <Show when={props.row.moreEdits > 0}>
        <text fg={theme().dim} paddingLeft={2}>
          {`and ${String(props.row.moreEdits)} more ${props.row.moreEdits === 1 ? "file" : "files"}`}
        </text>
      </Show>
    </box>
  );
}

function WorkRow(props: { readonly row: Of<"work"> }): JSX.Element {
  const { theme } = useApp();
  const spinner = useSpinner();

  return (
    <box flexDirection="row" width="100%" flexShrink={0}>
      <text
        fg={props.row.going ? theme().running : theme().muted}
        selectable={false}
        flexShrink={0}
      >
        {props.row.going ? `${spinner()} ` : "▸ "}
      </text>
      <text fg={theme().dim}>{props.row.text}</text>
    </box>
  );
}

function ChangesRow(props: { readonly row: Of<"changes"> }): JSX.Element {
  const { theme, screen } = useApp();
  const files = (): Of<"changes">["changes"]["files"] => props.row.changes.files;
  const count = (): number => files().length + (props.row.changes.more ?? 0);

  return (
    <box
      flexDirection="column"
      width="100%"
      flexShrink={0}
      border={["left"]}
      borderColor={theme().muted}
      paddingLeft={1}
    >
      <box flexDirection="row">
        <text fg={theme().foreground}>
          {`Changed ${String(count())} ${count() === 1 ? "file" : "files"}`}
        </text>
        <text fg={theme().diffAdded}>{`  +${String(props.row.changes.added)}`}</text>
        <text fg={theme().diffRemoved}>{` −${String(props.row.changes.removed)}`}</text>
      </box>
      <For each={files()}>
        {(file) => (
          <box flexDirection="row">
            <text fg={theme().path}>{shownPath(screen().folder, file.path)}</text>
            <text fg={theme().diffAdded}>{`  +${String(file.added)}`}</text>
            <text fg={theme().diffRemoved}>{` −${String(file.removed)}`}</text>
          </box>
        )}
      </For>
      <Show when={(props.row.changes.more ?? 0) > 0}>
        <text fg={theme().dim}>
          {`and ${String(props.row.changes.more ?? 0)} more ${props.row.changes.more === 1 ? "file" : "files"}`}
        </text>
      </Show>
      <text fg={theme().dim} selectable={false}>
        {props.row.changes.after === undefined
          ? "review and undo once the run has ended"
          : "ctrl+k → Review what the run changed, to read the diff or undo it"}
      </text>
    </box>
  );
}

function RowView(props: { readonly row: Row }): JSX.Element {
  const { theme, syntax } = useApp();

  return (
    <Switch>
      <Match when={props.row.kind === "user" && props.row}>
        {(row: Accessor<Of<"user">>) => <UserRow row={row()} />}
      </Match>
      <Match when={props.row.kind === "text" && props.row}>
        {(row: Accessor<Of<"text">>) => (
          <markdown
            content={row().text}
            syntaxStyle={syntax()}
            fg={theme().foreground}
            streaming={row().live}
          />
        )}
      </Match>
      <Match when={props.row.kind === "thinking" && props.row}>
        {(row: Accessor<Of<"thinking">>) => (
          <text fg={theme().thinking}>{`✻ ${row().text.replace(/\n+$/u, "")}`}</text>
        )}
      </Match>
      <Match when={props.row.kind === "work" && props.row}>
        {(row: Accessor<Of<"work">>) => <WorkRow row={row()} />}
      </Match>
      <Match when={props.row.kind === "activity" && props.row}>
        {(row: Accessor<Of<"activity">>) => (
          <text fg={theme().thinking} selectable={false}>{`✻ ${row().text}`}</text>
        )}
      </Match>
      <Match when={props.row.kind === "hint" && props.row}>
        {(row: Accessor<Of<"hint">>) => (
          <text fg={theme().muted} selectable={false}>
            {row().text}
          </text>
        )}
      </Match>
      <Match when={props.row.kind === "tool" && props.row}>
        {(row: Accessor<Of<"tool">>) => <ToolRow row={row()} />}
      </Match>
      <Match when={props.row.kind === "changes" && props.row}>
        {(row: Accessor<Of<"changes">>) => <ChangesRow row={row()} />}
      </Match>
      <Match when={props.row.kind === "ended" && props.row}>
        {(row: Accessor<Of<"ended">>) => (
          <text fg={row().tone === "error" ? theme().error : theme().dim}>{row().text}</text>
        )}
      </Match>
    </Switch>
  );
}

export function Transcript(): JSX.Element {
  const app = useApp();
  const { theme, screen } = app;
  const spinner = useSpinner();
  let box: ScrollBoxRenderable | undefined;
  const keys = createMemo(() => screen().rows.map((row) => row.key));
  const byKey = createMemo(() => new Map(screen().rows.map((row) => [row.key, row])));

  onMount(() => {
    const detach = app.attach.scroll((to) => {
      if (box === undefined) return;

      if (to === "latest") box.scrollTo(box.scrollHeight);
      else box.scrollBy((to === "page-up" ? -1 : 1) * Math.max(1, box.viewport.height - 2));
    });

    onCleanup(detach);
  });

  return (
    <scrollbox
      id="transcript"
      ref={(node) => (box = node)}
      stickyScroll
      stickyStart="bottom"
      scrollX={false}
      scrollY
      flexGrow={1}
      minHeight={0}
      paddingLeft={1}
      paddingRight={1}
      paddingTop={1}
      contentOptions={{ gap: 1 }}
      verticalScrollbarOptions={{
        trackOptions: {
          backgroundColor: theme().scrollbarTrack,
          foregroundColor: theme().scrollbarThumb,
        },
      }}
    >
      <Show when={screen().welcome}>
        <box flexDirection="column" flexShrink={0}>
          <text fg={theme().foreground}>Nyte</text>
          <text
            fg={theme().dim}
          >{`A new chat in ${screen().folder}. Nothing is sent until you press Enter.`}</text>
        </box>
      </Show>
      <For each={keys()}>
        {(key) => (
          <Show when={byKey().get(key)}>{(row: Accessor<Row>) => <RowView row={row()} />}</Show>
        )}
      </For>
      <For each={screen().sending}>{(text) => <text fg={theme().dim}>{`↑ ${text}`}</text>}</For>
      <Show when={screen().working}>
        {(working: Accessor<"queued" | "running" | "stopping">) => (
          <box flexDirection="row" flexShrink={0}>
            <text fg={theme().running} selectable={false}>{`${spinner()} `}</text>
            <text fg={theme().dim} selectable={false}>
              {working() === "queued"
                ? "waiting for the engine"
                : working() === "stopping"
                  ? "stopping: waiting for the run's commands to exit"
                  : "working"}
            </text>
          </box>
        )}
      </Show>
    </scrollbox>
  );
}
