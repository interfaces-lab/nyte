import type { InputRenderable } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import type { JSX } from "@opentui/solid";
import { createEffect, createMemo, For, Match, on, Show, Switch } from "solid-js";
import { useApp } from "../app/context.tsx";
import type { DialogModel } from "../model/screen.ts";
import type { Tone } from "../model/state.ts";

type Of<K extends DialogModel["kind"]> = Extract<DialogModel, { readonly kind: K }>;

function Field(props: {
  readonly value: string;
  readonly placeholder: string;
  readonly secret?: boolean;
}): JSX.Element {
  const app = useApp();
  const { theme } = app;
  let input: InputRenderable | undefined;
  const shown = (value: string): string =>
    props.secret === true ? "•".repeat(value.length) : value;

  const readBackFromDots = (drawn: string): string => {
    if (props.secret !== true) return drawn;
    const dots = shown(props.value);

    if (drawn.startsWith(dots)) return props.value + drawn.slice(dots.length);

    return dots.startsWith(drawn) ? props.value.slice(0, drawn.length) : drawn.replaceAll("•", "");
  };

  createEffect(
    on(
      () => props.value,
      (value) => {
        if (input !== undefined && input.value !== shown(value)) input.value = shown(value);
      },
    ),
  );

  return (
    <box flexDirection="row" flexShrink={0}>
      <text fg={theme().accent} flexShrink={0} selectable={false}>
        {"› "}
      </text>
      <input
        ref={(node) => {
          input = node;
          node.value = shown(props.value);
          queueMicrotask(() => node.focus());
        }}
        flexGrow={1}
        placeholder={props.placeholder}
        placeholderColor={theme().dim}
        backgroundColor={theme().transparent}
        focusedBackgroundColor={theme().transparent}
        textColor={theme().foreground}
        focusedTextColor={theme().foreground}
        cursorColor={theme().accent}
        onInput={(value) => {
          const text = readBackFromDots(value);

          if (text !== props.value) app.dispatch({ kind: "typed", text });
        }}
      />
    </box>
  );
}

function ListBody(props: { readonly model: Of<"list">; readonly room: number }): JSX.Element {
  const { theme } = useApp();

  const window = createMemo(() => {
    const count = props.model.items.length;
    const start = Math.max(
      0,
      Math.min(props.model.selected - Math.floor(props.room / 2), count - props.room),
    );

    return { start, items: props.model.items.slice(start, start + props.room) };
  });

  const color = (tone: Tone | undefined): string => theme()[tone ?? "foreground"];

  return (
    <box flexDirection="column" flexShrink={0}>
      <Show when={props.model.filter !== null}>
        <Field value={props.model.filter ?? ""} placeholder="Type to filter" />
      </Show>
      <Show when={props.model.items.length === 0 && props.model.status === null}>
        <text fg={theme().dim}>Nothing here.</text>
      </Show>
      <For each={window().items}>
        {(item, index) => {
          const chosen = (): boolean => window().start + index() === props.model.selected;

          return (
            <box
              flexDirection="row"
              backgroundColor={chosen() ? theme().hover : theme().transparent}
            >
              <text
                fg={chosen() ? theme().accent : theme().muted}
                flexShrink={0}
                selectable={false}
              >
                {chosen() ? "› " : "  "}
              </text>
              <text fg={color(item.tone)} wrapMode="none" flexShrink={0}>
                {item.label}
              </text>
              <Show when={item.detail}>
                <text fg={theme().dim} wrapMode="none">{`  ${item.detail ?? ""}`}</text>
              </Show>
            </box>
          );
        }}
      </For>
    </box>
  );
}

/** The one panel every dialog draws in: a title, what the model says about it, its body and its keys. */
export function DialogPanel(props: { readonly model: DialogModel }): JSX.Element {
  const { theme, syntax } = useApp();
  const dimensions = useTerminalDimensions();
  const room = (): number => Math.max(3, Math.min(14, dimensions().height - 12));
  const tall = (): number => Math.max(5, dimensions().height - 8);

  return (
    <box
      id="dialog"
      flexDirection="column"
      flexShrink={0}
      border
      borderStyle="rounded"
      borderColor={theme().promptBorderFocused}
      paddingLeft={1}
      paddingRight={1}
      marginLeft={1}
      marginRight={1}
    >
      <text fg={theme().foreground}>{props.model.title}</text>
      <Show when={props.model.status}>
        <text fg={theme().dim}>{props.model.status}</text>
      </Show>
      <Switch>
        <Match when={props.model.kind === "list" && props.model}>
          {(model: () => Of<"list">) => <ListBody model={model()} room={room()} />}
        </Match>
        <Match when={props.model.kind === "prompt" && props.model}>
          {(model: () => Of<"prompt">) => (
            <>
              <Field value={model().value} placeholder="" secret={model().secret} />
            </>
          )}
        </Match>
        <Match when={props.model.kind === "pair" && props.model}>
          {(model: () => Of<"pair">) => (
            <box flexDirection="column" flexShrink={0} alignItems="flex-start">
              <For each={model().qr}>
                {(line) => (
                  <text fg={theme().qrLight} bg={theme().qrDark} wrapMode="none" selectable={false}>
                    {line}
                  </text>
                )}
              </For>
            </box>
          )}
        </Match>
        <Match when={props.model.kind === "text" && props.model}>
          {(model: () => Of<"text">) => (
            <scrollbox id="dialog-text" focused scrollY scrollX={false} height={tall()}>
              <Show
                when={model().diff}
                fallback={<text fg={theme().foreground}>{model().text}</text>}
              >
                <diff
                  diff={model().text}
                  view="unified"
                  showLineNumbers
                  syntaxStyle={syntax()}
                  wrapMode="none"
                  fg={theme().foreground}
                  addedBg={theme().diffAddedBackground}
                  removedBg={theme().diffRemovedBackground}
                  addedLineNumberBg={theme().diffAddedGutterBackground}
                  removedLineNumberBg={theme().diffRemovedGutterBackground}
                  addedSignColor={theme().diffAdded}
                  removedSignColor={theme().diffRemoved}
                  lineNumberFg={theme().dim}
                  width="100%"
                />
              </Show>
            </scrollbox>
          )}
        </Match>
      </Switch>
      <text fg={theme().muted} selectable={false} wrapMode="none">
        {props.model.hint}
      </text>
    </box>
  );
}
