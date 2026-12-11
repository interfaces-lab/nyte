import { intent } from "@nyte-ai/ui/surface-theme";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { defaultMarker, props } from "@stylexjs/stylex";
import { Editor, Extension } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import type { ReactNodeViewProps } from "@tiptap/react";
import { useLayoutEffect } from "react";
import type { KeyboardEvent, MouseEvent, ReactElement, ReactNode } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { fileFromUrl, messageParts } from "../references/message-references.ts";
import type { MentionFile } from "../references/message-references.ts";
import { ComposerChipView, useReferenceOpener } from "./composer-chip.tsx";
import {
  ComposerDocument,
  ComposerEditing,
  ComposerHardBreak,
  ComposerParagraph,
  ComposerReference,
  ComposerText,
  composerReference,
  composerReferencesPlugin,
} from "./composer-document.ts";
import { composerStyles } from "./composer.stylex.ts";

const URL_PATTERN =
  /((https?:\/\/(www\.)?)|(www\.))[-\p{L}\p{N}@:%._+~#=]{1,256}\.[\p{L}\p{N}]{1,6}(?:[-\p{L}\p{N}()@:%_+.~#?&//=]*[\p{L}\p{N}()@_~#?&//=])?/gu;

const URL_SEPARATOR = /[.,;\s]/u;

const LINK_CLASS = props(intent.primary, composerStyles.composerUrlPill).className;

const SELECTED_MARKER = props(defaultMarker()).className;

function balancedUrl(text: string): string {
  let depth = 0;

  for (const character of text) {
    if (character === "(") depth += 1;
    else if (character === ")") depth -= 1;
  }

  let url = text;

  while (depth < 0 && url.endsWith(")")) {
    url = url.slice(0, -1);
    depth += 1;
  }

  return url;
}

function urlRanges(text: string, startsLine: boolean, endsLine: boolean) {
  return [...text.matchAll(URL_PATTERN)].flatMap((match) => {
    const url = balancedUrl(match[0]);
    const start = match.index;
    const end = start + url.length;

    const valid =
      (start > 0 ? URL_SEPARATOR.test(text[start - 1] ?? "") : startsLine) &&
      (end < text.length ? URL_SEPARATOR.test(text[end] ?? "") : endsLine);

    return valid ? [{ start, end, href: url.startsWith("http") ? url : `https://${url}` }] : [];
  });
}

function linkDecorations(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos, parent, index) => {
    if (node.text === undefined || parent === null) return;

    const lineEdge = (sibling: ProseMirrorNode | null): boolean =>
      sibling === null || sibling.type.name === ComposerHardBreak.name;

    for (const range of urlRanges(
      node.text,
      lineEdge(parent.maybeChild(index - 1)),
      lineEdge(parent.maybeChild(index + 1)),
    )) {
      decorations.push(
        Decoration.inline(pos + range.start, pos + range.end, {
          nodeName: "a",
          href: range.href,
          class: LINK_CLASS,
        }),
      );
    }
  });

  return DecorationSet.create(doc, decorations);
}

export function useComposerLinkHandlers() {
  const opener = useReferenceOpener();

  const intercept = (event: MouseEvent): void => {
    const link = event.target instanceof Element ? event.target.closest("a") : null;

    if (link === null) return;
    event.preventDefault();

    const file = fileFromUrl(link.href);

    if (file !== undefined) {
      const openFile = opener?.({ kind: "file", file });

      if (openFile !== undefined) {
        openFile();

        return;
      }
      void getShellBridge().openPath(file.path);

      return;
    }

    void getShellBridge().openExternal(link.href);
  };

  return {
    onClick: intercept,
    onAuxClick: (event: MouseEvent): void => {
      if (event.button === 1) intercept(event);
    },
    onKeyDownCapture: (event: KeyboardEvent): void => {
      if (event.key === "Enter" && event.target instanceof HTMLAnchorElement) {
        event.stopPropagation();
      }
    },
  };
}

export function focusComposer(editor: Editor, options?: FocusOptions): void {
  if (!editor.isEditable || editor.isDestroyed) return;
  editor.view.focus();

  if (options?.preventScroll !== true) editor.view.dispatch(editor.state.tr.scrollIntoView());
}

function ReferenceChip({ node, editor, getPos }: ReactNodeViewProps) {
  const reference = composerReference(node);

  const remove = (): void => {
    const pos = getPos();

    if (pos === undefined) return;
    editor.view.dispatch(closeHistory(editor.state.tr.delete(pos, pos + node.nodeSize)));
    focusComposer(editor);
  };

  return (
    <NodeViewWrapper as="span">
      {reference !== undefined && <ComposerChipView reference={reference} onRemove={remove} />}
    </NodeViewWrapper>
  );
}

export function createComposerEditor(files: ReadonlyMap<string, MentionFile>): Editor {
  return new Editor({
    extensions: [
      ComposerDocument,
      ComposerParagraph.configure({
        HTMLAttributes: { class: props(composerStyles.editorParagraph).className ?? "" },
      }),
      ComposerText,
      ComposerHardBreak,
      ComposerReference.extend({
        addNodeView: () =>
          ReactNodeViewRenderer(ReferenceChip, {
            as: "span",
            className: props(composerStyles.reference).className,
            attrs: ({ node }) => ({
              "data-composer-reference": composerReference(node)?.kind ?? "",
            }),
          }),
      }),
      Extension.create({
        name: "composerPlugins",
        addProseMirrorPlugins: () => [
          composerReferencesPlugin(files),
          new Plugin<DecorationSet>({
            state: {
              init: (_, state) => linkDecorations(state.doc),
              apply: (tr, links) => (tr.docChanged ? linkDecorations(tr.doc) : links),
            },
            props: {
              decorations(state) {
                return this.getState(state);
              },
            },
          }),
          new Plugin({
            props: {
              decorations: ({ doc, selection }) => {
                if (selection.empty) return DecorationSet.empty;
                const decorations: Decoration[] = [];
                doc.nodesBetween(selection.from, selection.to, (node, pos) => {
                  if (
                    composerReference(node) !== undefined &&
                    pos >= selection.from &&
                    pos + node.nodeSize <= selection.to
                  ) {
                    decorations.push(
                      Decoration.node(pos, pos + node.nodeSize, {
                        "data-composer-selected": "",
                        class: SELECTED_MARKER,
                      }),
                    );
                  }
                });

                return DecorationSet.create(doc, decorations);
              },
            },
          }),
        ],
      }),
      ComposerEditing,
    ],
    injectCSS: false,
  });
}

export function EditorViewLifetime({ editor }: { readonly editor: Editor }): null {
  // oxlint-disable-next-line nyte-code/no-direct-effect -- remounts a reused, destroyed Tiptap view before paint
  useLayoutEffect(() => {
    if (editor.isDestroyed) editor.mount(document.createElement("div"));
  }, [editor]);
  useMountEffect(() => () => editor.unmount());

  return null;
}

function LinkedText({
  text,
  startsLine,
  endsLine,
}: {
  readonly text: string;
  readonly startsLine: boolean;
  readonly endsLine: boolean;
}): ReactNode {
  const ranges = urlRanges(text, startsLine, endsLine);

  if (ranges.length === 0) return text;

  return ranges.flatMap((range, index) => [
    text.slice(ranges[index - 1]?.end ?? 0, range.start),
    <a key={range.start} href={range.href} className={LINK_CLASS}>
      {text.slice(range.start, range.end)}
    </a>,
    ...(index === ranges.length - 1 ? [text.slice(range.end)] : []),
  ]);
}

export function ComposerReadOnly({ text }: { readonly text: string }): ReactElement {
  const lines = text
    .replaceAll(/\n{3,}/gu, "\n\n")
    .replaceAll(/^\n+|\n+$/gu, "")
    .split(/\r?\n/u)
    .map((line) => messageParts(line, {}));

  const linkHandlers = useComposerLinkHandlers();

  return (
    <div
      contentEditable={false}
      translate="no"
      data-composer-readonly=""
      {...props(composerStyles.readOnly)}
      {...linkHandlers}
    >
      <p {...props(composerStyles.editorParagraph)}>
        {lines.flatMap((parts, line) => [
          ...(line === 0 ? [] : [<br key={`${String(line)}:break`} />]),
          ...parts.map((part, index) =>
            part.kind === "text" ? (
              <LinkedText
                key={`${String(line)}:${String(index)}`}
                text={part.text}
                startsLine={index === 0}
                endsLine={index === parts.length - 1}
              />
            ) : (
              <span
                key={`${String(line)}:${String(index)}`}
                data-composer-reference={part.reference.kind}
                {...props(composerStyles.reference)}
              >
                <span data-node-view-wrapper="" {...props(composerStyles.referenceWrapper)}>
                  <ComposerChipView reference={part.reference} />
                </span>
              </span>
            ),
          ),
        ])}
      </p>
    </div>
  );
}
