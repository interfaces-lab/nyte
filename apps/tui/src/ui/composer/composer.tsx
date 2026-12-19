import { decodePasteBytes, stripAnsiSequences, SyntaxStyle } from "@opentui/core";
import type { PasteEvent, TextareaRenderable } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import type { JSX } from "@opentui/solid";
import { createEffect, on, onCleanup, onMount } from "solid-js";
import { useApp } from "../../app/context.tsx";
import { GLYPHS } from "../../lib/constants.ts";
import type { Span } from "../../lib/mentions.ts";
import { Footer } from "../chrome/footer.tsx";

/**
 * The draft box. It marks skill, file and paste mentions, and hands every paste to the model,
 * which may collapse a long one to a label.
 */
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
    const { mentions, draft } = screen();
    const text = target.plainText;

    if (text !== draft) return;
    const type = target.extmarks.registerType("mention");
    const marked = target.extmarks.getAllForTypeId(type);

    if (mentions.length === 0 && marked.length === 0) return;

    for (const old of marked) target.extmarks.delete(old.id);

    for (const span of mentions) {
      target.extmarks.create({
        start: target.editBuffer.stringIndexToCellOffset(span.from),
        end: target.editBuffer.stringIndexToCellOffset(span.to),
        styleId: marking.ids[span.kind],
        typeId: type,
        virtual: span.kind === "paste",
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
          paste: style.registerStyle("paste", {
            fg: current.pasteForeground,
            bg: current.pasteBackground,
          }),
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
      const at = area.editBuffer.cellOffsetToStringIndex(area.cursorOffset);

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

      if (op.kind === "splice") {
        const text = area.plainText;
        const next = text.slice(0, op.from) + op.text + text.slice(op.to);

        reported = next;
        cursor = op.from + op.text.length;
        area.replaceText(next);
        area.cursorOffset = area.editBuffer.stringIndexToCellOffset(cursor);
        mark();

        return;
      }

      if (area.plainText !== op.text) area.setText(op.text);
      area.cursorOffset = op.cursor;
      report();
    });

    area?.focus();
    onCleanup(detach);
  });

  const paste = (event: PasteEvent): void => {
    const target = area;

    if (target === undefined || target.isDestroyed) return;
    event.preventDefault();
    const text = stripAnsiSequences(decodePasteBytes(event.bytes)).replaceAll(
      /(?![\t\n\r])\p{Cc}/gu,
      "",
    );
    const index = (cells: number): number => target.editBuffer.cellOffsetToStringIndex(cells);
    const selection = target.getSelection();
    const at = index(target.cursorOffset);

    app.dispatch({
      kind: "paste",
      text,
      draft: target.plainText,
      from: selection === null ? at : index(selection.start),
      to: selection === null ? at : index(selection.end),
    });
  };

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
        border={["top"]}
        borderStyle="single"
        borderColor={screen().editing ? theme().warning : theme().promptBorder}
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
          onPaste={paste}
        />
      </box>
      <Footer focused={!screen().editing} />
    </box>
  );
}
