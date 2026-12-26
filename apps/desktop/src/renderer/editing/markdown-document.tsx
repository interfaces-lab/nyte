import { create, props } from "@stylexjs/stylex";
import { Editor, Extension } from "@tiptap/core";
import type { Extensions } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import {
  EditorContent,
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
} from "@tiptap/react";
import type { ReactNodeViewProps } from "@tiptap/react";
import { useState, useSyncExternalStore } from "react";
import type { MouseEvent, ReactElement } from "react";
import { Button } from "@nyte-ai/ui/button";
import { intent } from "@nyte-ai/ui/surface-theme";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { fileFromUrl } from "../shared/message-references.ts";
import type { MentionFile } from "../lib/use-folder-files.ts";
import type { HighlightToken } from "@nyte-ai/ui/highlights";
import { codeBlockStyles, MermaidDiagram, proseStyles } from "@nyte-ai/ui/markdown";
import { ScrollArea } from "@nyte-ai/ui/scroll-area";
import { deferred } from "../lib/deferred.ts";
import { conversation } from "../theme/schema.stylex.ts";
import { fileUrl } from "./file-url.ts";
import { findHeading } from "./heading-anchors.ts";
import { parseMarkdown, readFrontmatter } from "./markdown-parse.ts";
import { reloadTransaction } from "./markdown-reload.ts";
import {
  MarkdownCodeBlock,
  MarkdownImage,
  MarkdownLink,
  markdownExtensions,
} from "./markdown-schema.ts";
import { markdownOrigin, serializeMarkdown } from "./markdown-serialize.ts";
import { markdownStyles } from "./markdown.stylex.ts";

export const highlights = deferred(() => import("@nyte-ai/ui/highlights"));

interface MarkdownBuffer {
  readonly text: () => string;
  readonly subscribe: (listener: () => void) => () => void;
  readonly edit: (contents: string) => void;
}

interface MarkdownDocumentProps {
  readonly buffer: MarkdownBuffer;
  readonly path: string;
  readonly label: string;
  readonly folder: string;
  readonly autoFocus?: boolean;
  readonly onOpenFile: (file: MentionFile) => void;
  readonly onOpenUrl: (url: string) => void;
}

type HighlightLines = readonly (readonly HighlightToken[])[];

const styles = create({
  scroll: { flex: 1 },
  column: {
    boxSizing: "border-box",
    width: "100%",
    maxWidth: conversation.readingMeasure,
    marginInline: "auto",
    paddingBlock: space.s6,
    paddingInline: space.s6,
  },
  editor: {
    outlineStyle: "none",
    whiteSpace: "pre-wrap",
    caretColor: role.contentPrimary,
  },
  properties: {
    display: "grid",
    gridTemplateColumns: "minmax(min-content, max-content) 1fr",
    columnGap: space.s4,
    rowGap: space.s1,
    marginBlockEnd: space.s5,
    paddingBlock: space.s2,
    paddingInline: space.s4,
    borderRadius: radius.card,
    backgroundColor: role.bgMutedTranslucent,
  },
  property: { display: "contents" },
  propertyKey: { color: role.contentSecondary },
  propertyValue: {
    margin: 0,
    minWidth: 0,
    color: role.contentPrimary,
    overflowWrap: "anywhere",
    textWrap: "pretty",
  },
  diagram: { display: "flex", flexDirection: "column", alignItems: "flex-start", gap: space.s1 },
  fill: { width: "100%" },
  image: { maxWidth: "100%", borderRadius: radius.control, verticalAlign: "middle" },
  imageLabel: { color: role.contentSecondary, fontFamily: type.fontSans },
});

export function MarkdownDocument(input: MarkdownDocumentProps): ReactElement {
  const [session, setSession] = useState<ReturnType<typeof createMarkdownSession>>();

  const contents = useSyncExternalStore(input.buffer.subscribe, () => input.buffer.text());

  const frontmatter = readFrontmatter(contents);

  useMountEffect(() => {
    const created = createMarkdownSession(input);

    setSession(created);

    return created.dispose;
  });

  return (
    <ScrollArea xstyle={styles.scroll}>
      <div data-slot="markdown-column" {...props(text.lg, styles.column)}>
        {frontmatter !== undefined && frontmatter.length > 0 && (
          <dl aria-label="Properties" {...props(text.base, styles.properties)}>
            {frontmatter.map(([key, value]) => (
              <div key={key} {...props(styles.property)}>
                <dt {...props(styles.propertyKey)}>{key}</dt>
                <dd {...props(styles.propertyValue)}>{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {session !== undefined && <EditorContent editor={session.editor} onClick={session.click} />}
      </div>
    </ScrollArea>
  );
}

function createMarkdownSession(input: MarkdownDocumentProps) {
  const parsed = parseMarkdown(input.buffer.text());
  let written = input.buffer.text();
  const base = new URL("file:///");
  base.pathname = input.path;

  const editor = new Editor({
    extensions: documentExtensions(base.href, input.folder),
    content: parsed.content,
    injectCSS: false,
    autofocus: input.autoFocus === true ? "start" : false,
    editorProps: {
      attributes: {
        "aria-label": input.label,
        "aria-multiline": "true",
        class: props(proseStyles.root, styles.editor).className ?? "",
      },
    },
    onUpdate: ({ editor: current }) => {
      written = serializeMarkdown(current.state.doc, origin);
      input.buffer.edit(written);
    },
  });

  let origin = markdownOrigin(editor.state.doc, parsed.layout);

  const reload = (): void => {
    const contents = input.buffer.text();

    if (contents === written) return;
    written = contents;
    const next = parseMarkdown(contents);
    const doc = editor.schema.nodeFromJSON(next.content);

    editor.view.dispatch(reloadTransaction(editor.state, doc).setMeta("preventUpdate", true));
    origin = markdownOrigin(editor.state.doc, next.layout);
  };

  const unsubscribe = input.buffer.subscribe(reload);

  return {
    editor,
    dispose: () => {
      unsubscribe();
      editor.destroy();
    },
    click: (event: MouseEvent<HTMLDivElement>): void => {
      const target = event.target;
      const link = target instanceof Element ? target.closest("a[href]") : null;

      if (link === null) return;
      event.preventDefault();

      if (editor.isEditable && !(event.metaKey || event.ctrlKey)) return;
      const href = link.getAttribute("href") ?? "";

      if (href.startsWith("#")) {
        const heading = findHeading(editor.state.doc, href);

        if (heading === undefined) return;
        editor.commands.setTextSelection(heading + 1);
        const shown = editor.view.nodeDOM(heading);

        if (shown instanceof Element) shown.scrollIntoView({ block: "start" });

        return;
      }

      if (/^[a-z][a-z\d+.-]*:/iu.test(href) && !href.startsWith("file:")) {
        const url = URL.parse(href);

        if (url?.protocol !== "http:" && url?.protocol !== "https:") return;
        input.onOpenUrl(url.href);

        return;
      }

      const file = workspaceFile(href, base.href);

      if (file !== undefined) input.onOpenFile(file);
    },
  };
}

function workspaceFile(href: string, base: string) {
  const url = URL.parse(href, base);

  if (url === null) return undefined;
  url.hash = "";
  url.search = "";

  return fileFromUrl(url.href);
}

function documentExtensions(base: string, folder: string): Extensions {
  const views: Extensions = [
    MarkdownCodeBlock.extend({
      addNodeView: () => ReactNodeViewRenderer(CodeBlockView, { as: "div" }),
    }),
    MarkdownImage.extend({
      addNodeView: () =>
        ReactNodeViewRenderer(
          (view: ReactNodeViewProps) => <ImageView {...view} base={base} folder={folder} />,
          { as: "span" },
        ),
    }),
    MarkdownLink.extend({
      renderHTML: ({ mark }) => [
        "a",
        {
          href: String(mark.attrs["href"]),
          title: String(mark.attrs["href"]),
          class: props(intent.primary, proseStyles.link, proseStyles.webLink).className ?? "",
        },
        0,
      ],
    }),
    Extension.create({
      name: "markdownDecorations",
      addProseMirrorPlugins: () => [codeHighlighting(), plainWrapWhileEditing()],
    }),
  ];

  const replaced = new Set(views.map((extension) => extension.name));

  return [...markdownExtensions.filter((extension) => !replaced.has(extension.name)), ...views];
}

function codeLanguage(node: ProseMirrorNode): string {
  return (
    String(node.attrs["info"] ?? "")
      .trim()
      .toLowerCase()
      .split(/\s+/u)[0] ?? ""
  );
}

function CodeBlockView(view: ReactNodeViewProps): ReactElement {
  const [editing, setEditing] = useState(false);

  const code = (
    <figure {...props(codeBlockStyles.figure)}>
      <div data-nyte-scrollport {...props(codeBlockStyles.scroll)}>
        <pre data-nyte-code {...props(text.code, codeBlockStyles.pre, markdownStyles.pre)}>
          <NodeViewContent<"code"> as="code" />
        </pre>
      </div>
    </figure>
  );

  if (codeLanguage(view.node) !== "mermaid") return <NodeViewWrapper>{code}</NodeViewWrapper>;
  const sourceShown = editing || view.selectionInside === true;

  return (
    <NodeViewWrapper {...props(styles.diagram)}>
      <div contentEditable={false} {...props(styles.fill)}>
        <MermaidDiagram source={view.node.textContent} />
      </div>
      {view.editor.isEditable && (
        <div contentEditable={false}>
          <Button size="sm" onClick={() => setEditing(!sourceShown)}>
            {sourceShown ? "Hide Diagram Source" : "Edit Diagram"}
          </Button>
        </div>
      )}
      <div hidden={!sourceShown} {...props(styles.fill)}>
        {code}
      </div>
    </NodeViewWrapper>
  );
}

function ImageView(
  view: ReactNodeViewProps & { readonly base: string; readonly folder: string },
): ReactElement {
  const source = String(view.node.attrs["src"] ?? "");
  const alt = String(view.node.attrs["alt"] ?? "");
  const local = /^[a-z][a-z\d+.-]*:/iu.test(source) ? undefined : workspaceFile(source, view.base);

  return (
    <NodeViewWrapper as="span">
      {source.startsWith("data:image/") ? (
        <img src={source} alt={alt} {...props(styles.image)} />
      ) : local === undefined ? (
        <span {...props(styles.imageLabel)}>{alt || source}</span>
      ) : (
        <WorkspaceImage path={local.path} alt={alt} folder={view.folder} />
      )}
    </NodeViewWrapper>
  );
}

function WorkspaceImage(input: {
  readonly path: string;
  readonly alt: string;
  readonly folder: string;
}): ReactElement {
  const path = input.path;
  const [broken, setBroken] = useState(false);

  if (broken) {
    return <span {...props(styles.imageLabel)}>{input.alt || path.split("/").at(-1)}</span>;
  }

  return (
    <img
      src={fileUrl(path, input.folder)}
      alt={input.alt}
      onError={() => setBroken(true)}
      {...props(styles.image)}
    />
  );
}

// WARNING: `text-wrap: pretty` moves words before the caret as text is typed, so the edited paragraph wraps plainly until the caret leaves it.
function plainWrapWhileEditing(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    state: {
      init: () => DecorationSet.empty,
      apply: (transaction, previous) => {
        const { $head } = transaction.selection;

        if ($head.parent.type.name !== "paragraph") return DecorationSet.empty;
        const held = previous.map(transaction.mapping, transaction.doc);

        if (held.find($head.pos, $head.pos).length > 0) return held;

        return transaction.docChanged
          ? DecorationSet.create(transaction.doc, [
              Decoration.node($head.before(), $head.after(), { style: "text-wrap: stable" }),
            ])
          : DecorationSet.empty;
      },
    },
    props: {
      decorations(state) {
        return this.getState(state);
      },
    },
  });
}

const highlightKey = new PluginKey<DecorationSet>("markdownHighlight");

function codeHighlighting(): Plugin<DecorationSet> {
  const cache = new Map<string, HighlightLines | null>();
  let view: EditorView | undefined;

  const request = (id: string, code: string, language: string): void => {
    cache.set(id, null);
    void highlights.load().then((runtime) => {
      cache.set(id, runtime.highlightTokens(code, language) ?? []);

      if (view !== undefined && !view.isDestroyed) {
        view.dispatch(view.state.tr.setMeta(highlightKey, true));
      }
    });
  };

  const decorate = (doc: ProseMirrorNode, previous: DecorationSet): DecorationSet => {
    const decorations: Decoration[] = [];
    const used = new Set<string>();

    doc.descendants((node, position) => {
      if (node.type.name !== "codeBlock") return true;
      const language = codeLanguage(node);

      if (language === "" || language === "mermaid") return false;
      const id = `${language}\0${node.textContent}`;
      const lines = cache.get(id);
      used.add(id);

      if (lines === undefined) request(id, node.textContent, language);

      if (lines === undefined || lines === null) {
        decorations.push(...previous.find(position, position + node.nodeSize));

        return false;
      }

      let offset = position + 1;

      for (const line of lines) {
        for (const token of line) {
          const end = offset + token.content.length;

          if (token.style !== "") {
            decorations.push(Decoration.inline(offset, end, { style: token.style }));
          }
          offset = end;
        }

        offset += 1;
      }

      return false;
    });

    for (const id of cache.keys()) if (!used.has(id)) cache.delete(id);

    return DecorationSet.create(doc, decorations);
  };

  return new Plugin<DecorationSet>({
    key: highlightKey,
    state: {
      init: (_, state) => decorate(state.doc, DecorationSet.empty),
      apply: (transaction, previous) =>
        transaction.docChanged || transaction.getMeta(highlightKey) === true
          ? decorate(transaction.doc, previous.map(transaction.mapping, transaction.doc))
          : previous,
    },
    view: (editorView) => {
      view = editorView;

      return {};
    },
    props: {
      decorations(state) {
        return highlightKey.getState(state);
      },
    },
  });
}
