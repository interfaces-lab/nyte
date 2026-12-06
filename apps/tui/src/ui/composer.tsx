import type { TextareaRenderable } from "@opentui/core";
import type { JSX } from "@opentui/solid";
import { createEffect, For, on, onCleanup, onMount, Show } from "solid-js";
import type { Accessor } from "solid-js";
import { useApp } from "../app/context.tsx";
import type { ScreenModel } from "../model/screen.ts";

function WaitingRows(): JSX.Element {
  const { theme, screen } = useApp();

  return (
    <Show when={screen().inbox.length > 0}>
      <box flexDirection="column" paddingLeft={2} paddingRight={2} flexShrink={0}>
        <For each={screen().inbox}>
          {(item) => (
            <text fg={theme().dim} wrapMode="none">
              {`${item.delivery === "steer" ? "↳ steers the run" : "⋯ queued"}: ${item.text.split("\n")[0] ?? ""}`}
            </text>
          )}
        </For>
        <Show when={screen().moreWaiting > 0}>
          <text fg={theme().dim}>{`and ${String(screen().moreWaiting)} more waiting`}</text>
        </Show>
        <Show when={screen().held}>
          <text fg={theme().warning}>
            Held since the run was stopped. Send a message, or ctrl+q then d, to deliver them.
          </text>
        </Show>
      </box>
    </Show>
  );
}

function QuestionPanel(props: {
  readonly model: NonNullable<ScreenModel["question"]>;
}): JSX.Element {
  const { theme } = useApp();

  return (
    <box flexDirection="column" paddingLeft={2} paddingRight={2} flexShrink={0}>
      <text fg={theme().warning}>{`? ${props.model.question.text}`}</text>
      <For each={props.model.question.options ?? []}>
        {(option, index) => (
          <text fg={index() === props.model.selected ? theme().accent : theme().foreground}>
            {`${index() === props.model.selected ? "›" : " "} ${option.label}`}
          </text>
        )}
      </For>
    </box>
  );
}

function MentionMenu(props: { readonly model: NonNullable<ScreenModel["mention"]> }): JSX.Element {
  const { theme } = useApp();

  return (
    <box flexDirection="column" paddingLeft={2} paddingRight={2} flexShrink={0}>
      <Show when={props.model.paths.length === 0}>
        <text fg={theme().dim}>No file in the chat's folder matches.</text>
      </Show>
      <For each={props.model.paths}>
        {(path, index) => (
          <text
            fg={index() === props.model.selected ? theme().accent : theme().dim}
            wrapMode="none"
          >
            {`${index() === props.model.selected ? "›" : " "} ${path}`}
          </text>
        )}
      </For>
    </box>
  );
}

/** The message box, with what waits above it and the file menu below. It reports each edit and takes the model's edits back. */
export function Composer(): JSX.Element {
  const app = useApp();
  const { theme, screen } = app;
  let area: TextareaRenderable | undefined;
  let reported = "";
  let cursor = 0;

  const report = (): void => {
    queueMicrotask(() => {
      if (area === undefined || area.isDestroyed) return;
      const text = area.plainText;
      const at = area.editBuffer.getTextRange(0, area.cursorOffset).length;

      if (text === reported && at === cursor) return;
      reported = text;
      cursor = at;
      app.dispatch({ kind: "draft", text, cursor: at });
    });
  };

  onMount(() => {
    const detach = app.attach.composer((op) => {
      if (area === undefined || area.isDestroyed) return;

      if (op.kind === "focus") {
        area.focus();

        return;
      }

      if (area.plainText !== op.text) area.setText(op.text);
      area.cursorOffset = op.cursor;
      report();
    });

    area?.focus();
    onCleanup(detach);
  });

  createEffect(
    on(
      () => screen().dialog === null,
      (free) => {
        if (area === undefined) return;
        area.focusable = free;

        if (free) area.focus();
        else area.blur();
      },
    ),
  );

  return (
    <box flexDirection="column" width="100%" flexShrink={0}>
      <WaitingRows />
      <Show when={screen().question}>
        {(model: Accessor<NonNullable<ScreenModel["question"]>>) => (
          <QuestionPanel model={model()} />
        )}
      </Show>
      <box
        flexDirection="row"
        flexShrink={0}
        border
        borderStyle="rounded"
        borderColor={screen().editing ? theme().warning : theme().promptBorderFocused}
        paddingLeft={1}
        paddingRight={1}
        marginLeft={1}
        marginRight={1}
      >
        <text fg={theme().user} flexShrink={0} selectable={false}>
          {screen().editing ? "✎ " : "› "}
        </text>
        <textarea
          ref={(node) => (area = node)}
          id="input"
          flexGrow={1}
          flexBasis={0}
          minWidth={1}
          minHeight={1}
          maxHeight={8}
          wrapMode="word"
          placeholder={screen().placeholder}
          placeholderColor={theme().dim}
          backgroundColor={theme().transparent}
          focusedBackgroundColor={theme().transparent}
          textColor={theme().foreground}
          focusedTextColor={theme().foreground}
          cursorColor={theme().user}
          selectionBg={theme().selectionBackground}
          selectionFg={theme().selectionForeground}
          onContentChange={report}
          onCursorChange={report}
        />
      </box>
      <Show when={screen().mention}>
        {(model: Accessor<NonNullable<ScreenModel["mention"]>>) => <MentionMenu model={model()} />}
      </Show>
    </box>
  );
}
