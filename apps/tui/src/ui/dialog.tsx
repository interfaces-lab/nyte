import { TextAttributes } from "@opentui/core";
import type { InputRenderable, ScrollBoxRenderable } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import type { JSX } from "@opentui/solid";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Index,
  Match,
  on,
  Show,
  Switch,
} from "solid-js";
import type { Accessor } from "solid-js";
import { useApp } from "../app/context.tsx";
import { GLYPHS } from "../lib/constants.ts";
import { displayWidth, padDisplay } from "../lib/width.ts";
import type { Item } from "../model/dialogs.ts";
import type { DialogModel } from "../model/screen.ts";
import { cut, Note, Panel, revealRow, useBodyWidth } from "./dialogs/panel.tsx";

type Of<K extends DialogModel["kind"]> = Extract<DialogModel, { readonly kind: K }>;

const PREFIX_WIDTH = 2;

const LABEL_GAP = 4;

const DETAIL_MIN_WIDTH = 43;

function Field(props: {
  readonly value: string;
  readonly placeholder: string;
  readonly secret?: boolean;
  readonly marker?: boolean;
  readonly trailing?: string;
}): JSX.Element {
  const app = useApp();
  const { theme } = app;
  let input: InputRenderable | undefined;
  const shown = (value: string): string =>
    props.secret === true ? "•".repeat(value.length) : value;

  const readBackFromDots = (drawn: string, cursor: number): string => {
    const { value } = props;

    if (drawn === shown(value)) return value;
    const before = drawn.slice(0, cursor);
    const after = Math.max(0, value.length - (drawn.length - cursor));
    const kept = Math.min(before.length - before.replace(/^•+/u, "").length, after);

    return value.slice(0, kept) + before.slice(kept).replaceAll("•", "") + value.slice(after);
  };

  const edited = (field: InputRenderable, drawn: string): void => {
    if (props.secret !== true) {
      if (drawn !== props.value) app.dispatch({ kind: "typed", text: drawn });

      return;
    }
    const cursor = field.editBuffer.cellOffsetToStringIndex(field.cursorOffset);
    const text = readBackFromDots(drawn, cursor);

    if (text !== props.value) app.dispatch({ kind: "typed", text });
    if (drawn === shown(text)) return;
    field.value = shown(text);
    field.cursorOffset = field.editBuffer.stringIndexToCellOffset(cursor);
  };

  createEffect(
    on(
      () => props.value,
      (value) => {
        if (input !== undefined && input.value !== shown(value)) input.value = shown(value);
      },
    ),
  );

  const background = (): string =>
    props.marker === true ? theme().selectionBackground : theme().transparent;

  const foreground = (): string =>
    props.marker === true ? theme().selectionForeground : theme().foreground;

  return (
    <box flexDirection="row" flexShrink={0} height={1} backgroundColor={background()}>
      <Show when={props.marker}>
        <text fg={foreground()} flexShrink={0} selectable={false}>
          {`${GLYPHS.prompt} `}
        </text>
      </Show>
      <input
        ref={(node) => {
          input = node;
          node.value = shown(props.value);
          queueMicrotask(() => node.focus());
        }}
        flexGrow={1}
        placeholder={props.placeholder}
        placeholderColor={theme().dim}
        backgroundColor={background()}
        focusedBackgroundColor={background()}
        textColor={foreground()}
        focusedTextColor={foreground()}
        cursorColor={foreground()}
        onInput={(value) => {
          if (input !== undefined) edited(input, value);
        }}
      />
      <Show when={props.trailing}>
        {(trailing: Accessor<string>) => (
          <text fg={theme().dim} flexShrink={0} selectable={false}>
            {trailing()}
          </text>
        )}
      </Show>
    </box>
  );
}

function ListRow(props: {
  readonly item: Item;
  readonly index: number;
  readonly selected: number;
  readonly labelColumn: number;
  readonly width: number;
}): JSX.Element {
  const app = useApp();
  const { theme } = app;
  const [hovered, setHovered] = createSignal(false);
  const chosen = (): boolean => props.index === props.selected;
  const foreground = (): string =>
    chosen() ? theme().selectionForeground : theme()[props.item.tone ?? "foreground"];

  const detail = (): string | null => {
    const room = props.width - PREFIX_WIDTH - props.labelColumn - LABEL_GAP;
    const text = props.item.detail ?? "";

    return props.width < DETAIL_MIN_WIDTH || text === "" || room <= 0 ? null : cut(text, room);
  };

  return (
    <text
      height={1}
      width="100%"
      wrapMode="none"
      selectable={false}
      flexShrink={0}
      bg={chosen() ? theme().selectionBackground : hovered() ? theme().hover : undefined}
      onMouseOver={() => setHovered(true)}
      onMouseOut={() => setHovered(false)}
      onMouseUp={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        app.dispatch({ kind: "move", by: props.index - props.selected });
        app.dispatch({ kind: "accept" });
      }}
    >
      <span style={{ fg: foreground() }}>{chosen() ? `${GLYPHS.prompt} ` : "  "}</span>
      <Show
        when={props.item.parts}
        fallback={
          <span
            style={{
              fg: foreground(),
              attributes: chosen() ? TextAttributes.BOLD : TextAttributes.NONE,
            }}
          >
            {padDisplay(cut(props.item.label, props.labelColumn), props.labelColumn)}
          </span>
        }
      >
        {(parts: Accessor<NonNullable<Item["parts"]>>) => (
          <Index each={parts()}>
            {(part) => (
              <span
                style={{
                  fg: theme()[part().tone],
                  attributes: chosen() ? TextAttributes.BOLD : TextAttributes.NONE,
                }}
              >
                {part().text}
              </span>
            )}
          </Index>
        )}
      </Show>
      <Show when={detail()}>
        {(shown: Accessor<string>) => (
          <span style={{ fg: chosen() ? theme().selectionForeground : theme().dim }}>
            {`${" ".repeat(LABEL_GAP)}${shown()}`}
          </span>
        )}
      </Show>
    </text>
  );
}

function ListBody(props: { readonly model: Of<"list"> }): JSX.Element {
  const width = useBodyWidth();
  const dimensions = useTerminalDimensions();
  const cap = (): number => Math.max(1, Math.floor(dimensions().height / 2) - 6);
  let scroll: ScrollBoxRenderable | undefined;

  const labelColumn = createMemo(() => {
    const widest = props.model.items.reduce(
      (max, item) => Math.max(max, displayWidth(item.label)),
      0,
    );

    return Math.max(1, Math.min(widest, width() - PREFIX_WIDTH));
  });

  const empty = (): string | null => {
    if (props.model.items.length > 0 || props.model.status !== null) return null;

    return (props.model.filter ?? "") === "" ? "Nothing here" : "No matches";
  };

  createEffect(
    on(
      () => props.model.selected,
      (selected) => revealRow(scroll, selected),
    ),
  );

  return (
    <>
      <Show when={props.model.filter !== null}>
        <Field
          value={props.model.filter ?? ""}
          placeholder="type to filter"
          trailing={width() < DETAIL_MIN_WIDTH ? "" : ` ${String(props.model.items.length)}`}
        />
      </Show>
      <Show when={empty()}>{(text: Accessor<string>) => <Note text={text()} />}</Show>
      <Show when={props.model.items.length > 0}>
        <scrollbox
          ref={(box) => {
            scroll = box;
            box.viewport.on("resize", () => revealRow(box, props.model.selected));
          }}
          height={Math.min(props.model.items.length, cap())}
          flexShrink={0}
          scrollX={false}
          scrollY
          scrollbarOptions={{ visible: false }}
        >
          <For each={props.model.items}>
            {(item, index) => (
              <ListRow
                item={item}
                index={index()}
                selected={props.model.selected}
                labelColumn={labelColumn()}
                width={width()}
              />
            )}
          </For>
        </scrollbox>
      </Show>
    </>
  );
}

export function DialogPanel(props: { readonly model: DialogModel }): JSX.Element {
  const { theme, syntax } = useApp();
  const dimensions = useTerminalDimensions();
  const tall = (): number => Math.max(5, dimensions().height - 8);

  return (
    <Panel id="dialog" title={props.model.title} hints={props.model.hint}>
      <Show when={props.model.status}>
        {(status: Accessor<string>) => <Note text={status()} />}
      </Show>
      <Switch>
        <Match when={props.model.kind === "list" && props.model}>
          {(model: () => Of<"list">) => <ListBody model={model()} />}
        </Match>
        <Match when={props.model.kind === "prompt" && props.model}>
          {(model: () => Of<"prompt">) => (
            <Field
              marker
              value={model().value}
              placeholder={model().placeholder ?? (model().secret ? "paste here" : "type here")}
              secret={model().secret}
            />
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
            <scrollbox
              id="dialog-text"
              focused
              scrollY
              scrollX={false}
              height={tall()}
              verticalScrollbarOptions={{
                trackOptions: {
                  backgroundColor: theme().scrollbarTrack,
                  foregroundColor: theme().scrollbarThumb,
                },
              }}
            >
              <Show
                when={model().diff}
                fallback={
                  <text fg={theme().foreground} wrapMode="word">
                    {model().text}
                  </text>
                }
              >
                <diff
                  diff={model().text}
                  view="unified"
                  showLineNumbers
                  syntaxStyle={syntax().normal}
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
    </Panel>
  );
}
