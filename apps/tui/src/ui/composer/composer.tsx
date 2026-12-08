import { SyntaxStyle } from "@opentui/core";
import type { TextareaRenderable } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import type { JSX } from "@opentui/solid";
import { createEffect, on, onCleanup, onMount } from "solid-js";
import { useApp } from "../../app/context.tsx";
import { GLYPHS } from "../../lib/constants.ts";
import type { Span } from "../../lib/mentions.ts";
import { cellOffset } from "../../lib/width.ts";
import { Footer } from "../chrome/footer.tsx";

/** The message box. It reports each edit and takes the model's edits back. */
export function Composer(): JSX.Element {
  const app = useApp();
  const { theme, screen } = app;
  const renderer = useRenderer();
  let area: TextareaRenderable | undefined;
  let marking: {
    readonly style: SyntaxStyle;
    readonly ids: Readonly<Record<Span["kind"], number>>;
  } | null = null;

  const mark = (): void => {
    const target = area;

    if (target === undefined || target.isDestroyed || marking === null) return;
    const { mentions } = screen();
    const type = target.extmarks.registerType("mention");
    const marked = target.extmarks.getAllForTypeId(type);

    if (mentions.length === 0 && marked.length === 0) return;

    for (const old of marked) target.extmarks.delete(old.id);
    const text = target.plainText;
    const tab = target.editBuffer.getTabWidth();
    const cell = (index: number): number =>
      cellOffset(text, index, target.ctx.widthMethod, tab, renderer.nativeScene);

    for (const span of mentions) {
      target.extmarks.create({
        start: cell(span.from),
        end: cell(span.to),
        styleId: marking.ids[span.kind],
        typeId: type,
      });
    }
  };

  createEffect(
    on(theme, (current) => {
      const previous = marking;
      const style = SyntaxStyle.create(renderer.nativeScene);

      marking = {
        style,
        ids: {
          skill: style.registerStyle("skill", { fg: current.warning, bg: current.pasteBackground }),
          file: style.registerStyle("file", { fg: current.accent, bg: current.pasteBackground }),
        },
      };

      if (area !== undefined) area.syntaxStyle = style;
      mark();
      previous?.style.destroy();
    }),
  );

  createEffect(on(() => screen().mentions, mark));
  onCleanup(() => marking?.style.destroy());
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
      <box
        id="input-box"
        flexDirection="row"
        flexShrink={0}
        border={["top", "right", "left"]}
        borderStyle="rounded"
        borderColor={screen().editing ? theme().warning : theme().promptBorderFocused}
        paddingLeft={1}
        paddingRight={1}
        marginLeft={1}
        marginRight={1}
      >
        <text id="input-prompt" fg={theme().user} flexShrink={0} wrapMode="none" selectable={false}>
          {screen().editing ? "✎ " : `${GLYPHS.prompt} `}
        </text>
        <textarea
          ref={(node) => {
            area = node;

            if (marking !== null) node.syntaxStyle = marking.style;
          }}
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
      <Footer focused={!screen().editing} />
    </box>
  );
}
