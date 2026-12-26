import "@nyte-ai/ui/words/styles.css";
import type { Connection } from "@nyte-ai/sdk/connect";
import { getHighlighterIfLoaded } from "@nyte-ai/ui/diffs";
import type { TokenEventBase } from "@nyte-ai/ui/diffs";
import type { EditorSelection } from "@nyte-ai/ui/diffs/edit";
import { Button } from "@nyte-ai/ui/button";
import { DiagnosticIcon } from "@nyte-ai/ui/editor/diagnostic";
import { EditorPopup, EditorPopupSection, EditorPopupSignature } from "@nyte-ai/ui/editor/popup";
import type { EditorPopupAnchor } from "@nyte-ai/ui/editor/popup";
import { Loader } from "@nyte-ai/ui/loader";
import { intent } from "@nyte-ai/ui/surface-theme";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { appearance, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { defaultUrlTransform, Markdown } from "@nyte-ai/ui/words/react";
import type { Components } from "@nyte-ai/ui/words/react";
import { create, props } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement, SyntheticEvent } from "react";
import { WORD_CHARACTER, wordStart } from "./words.ts";
import { highlightCode } from "@nyte-ai/ui/highlights";
import { absolutePath, fileAddress } from "../workbench/paths.ts";
import { duringText, fileUriToRelative } from "./lsp.ts";
import { editorHighlighterOptions } from "../editing/syntax-themes.ts";
import type {
  CodeActionItem,
  DefinitionTarget,
  LocatedTarget,
  DiagnosticItem,
  DiagnosticSeverity,
  LspPosition,
  LspRange,
} from "./lsp.ts";

type MarkdownPlugins = NonNullable<ComponentProps<typeof Markdown>["plugins"]>;

const SEVERITY_RANK: Readonly<Record<DiagnosticSeverity, number>> = {
  error: 0,
  warning: 1,
  information: 2,
  hint: 3,
};

const docPluginsByLang = new Map<string, MarkdownPlugins>();
const CODE_BLOCK_PREFIX = '<div data-markdown="code-block"';
const EXTERNAL_LINK_ARROW_SVG =
  '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5L8.5 3.5M4.5 3.5h4v4"/></svg>';

export function primaryModifier(
  event: { readonly metaKey: boolean; readonly ctrlKey: boolean },
  mac: boolean,
): boolean {
  return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

export async function loadTargetLines(input: {
  readonly connection: Connection;
  readonly folder: string;
  readonly activePath: string;
  readonly activeText: () => string | undefined;
  readonly targets: readonly DefinitionTarget[];
}): Promise<ReadonlyMap<string, readonly string[]>> {
  const entries = await Promise.all(
    [...new Set(input.targets.map((target) => target.path))].map(async (filePath) => {
      if (filePath === input.activePath) {
        const active = input.activeText();
        if (active !== undefined) return [filePath, active.split("\n")] as const;
      }
      const content = await input.connection
        .call("files.read", fileAddress(absolutePath(filePath, input.folder), input.folder))
        .catch(() => undefined);
      return [filePath, content?.text === undefined ? [] : content.text.split("\n")] as const;
    }),
  );
  return new Map(entries);
}

export function identifierAtPosition(line: string, position: LspPosition) {
  const start = wordStart(line, position.character);
  let end = position.character;
  while (end < line.length && WORD_CHARACTER.test(line.charAt(end))) end += 1;
  return start === end || /\p{N}/u.test(line.charAt(start))
    ? undefined
    : {
        name: line.slice(start, end),
        range: {
          start: { line: position.line, character: start },
          end: { line: position.line, character: end },
        },
      };
}

export function caretFromSelection(
  selection: EditorSelection | undefined,
): LspPosition | undefined {
  if (selection === undefined) return undefined;
  const head = selection.direction === -1 ? selection.start : selection.end;
  return { line: head.line, character: head.character };
}

export function rangeCoversPosition(
  target: LocatedTarget,
  path: string,
  position: LspPosition,
): boolean {
  if (target.path !== path) return false;
  const { start, end } = target.range;
  return (
    start.line <= position.line &&
    position.line <= end.line &&
    (position.line > start.line || position.character >= start.character) &&
    (position.line < end.line || position.character <= end.character)
  );
}

export function tokenPosition(token: TokenEventBase): LspPosition {
  return {
    line: token.lineNumber - 1,
    character: token.lineCharStart + Math.max(0, token.tokenText.search(WORD_CHARACTER)),
  };
}

function comparePositions(left: LspPosition, right: LspPosition): number {
  return left.line === right.line ? left.character - right.character : left.line - right.line;
}

export function diagnosticsAtPosition(
  diagnostics: readonly DiagnosticItem[],
  position: LspPosition,
  tokenRange?: LspRange,
): readonly DiagnosticItem[] {
  const query: LspRange = tokenRange ?? { start: position, end: position };
  return diagnostics
    .filter(
      (diagnostic) =>
        comparePositions(diagnostic.range.start, query.end) <= 0 &&
        comparePositions(query.start, diagnostic.range.end) <= 0,
    )
    .toSorted(
      (left, right) =>
        SEVERITY_RANK[left.severity] - SEVERITY_RANK[right.severity] ||
        comparePositions(left.range.start, right.range.start) ||
        comparePositions(left.range.end, right.range.end),
    );
}

export function mergeDiagnosticRanges(
  diagnostics: readonly DiagnosticItem[],
  fallback: LspRange,
): LspRange {
  const first = diagnostics[0];
  if (first === undefined) return fallback;
  let start = first.range.start;
  let end = first.range.end;
  for (let index = 1; index < diagnostics.length; index += 1) {
    const item = diagnostics[index];
    if (item === undefined) continue;
    if (comparePositions(item.range.start, start) < 0) start = item.range.start;
    if (comparePositions(item.range.end, end) > 0) end = item.range.end;
  }
  return { start, end };
}

export function codeActionContextFor(
  diagnostics: readonly DiagnosticItem[],
  position: LspPosition,
  selectionRange: LspRange,
): { readonly range: LspRange; readonly diagnostics: readonly DiagnosticItem[] } {
  const matching = diagnosticsAtPosition(diagnostics, position, selectionRange);
  const onLine =
    matching.length > 0 ? undefined : diagnostics.find((d) => d.range.start.line === position.line);
  const target = matching.length > 0 ? matching : onLine === undefined ? [] : [onLine];
  return { range: mergeDiagnosticRanges(target, selectionRange), diagnostics: target };
}

export function selectQuickFixes(actions: readonly CodeActionItem[]): readonly CodeActionItem[] {
  const explicit = actions.filter(
    (action) => action.kind === "quickfix" || action.kind.startsWith("quickfix."),
  );
  const candidates =
    explicit.length > 0 ? explicit : actions.filter((action) => action.kind === "");
  return candidates.toSorted((left, right) => Number(right.preferred) - Number(left.preferred));
}

function escapeHtml(text: string): string {
  return text.replaceAll(/[&<>"]/gu, (ch) =>
    ch === "&" ? "&amp;" : ch === "<" ? "&lt;" : ch === ">" ? "&gt;" : "&quot;",
  );
}

function normalizeLanguage(lang: string, fallbackLang: string): string {
  const cleaned = lang.trim().toLowerCase().split(/\s+/u)[0] ?? "";
  const candidate =
    cleaned === "" || cleaned === "text" || cleaned === "plaintext" ? fallbackLang : cleaned;
  return candidate === "" || candidate === "text" || candidate === "plaintext" ? "" : candidate;
}

function highlightWithShiki(code: string, lang: string): readonly string[] | undefined {
  const { theme } = editorHighlighterOptions();
  const highlighter = getHighlighterIfLoaded({ theme });
  if (highlighter === undefined || !highlighter.hasLoadedLanguages([lang])) return undefined;

  return highlighter
    .codeToTokens(code, {
      lang,
      themes: theme,
      defaultColor: false,
      cssVariablePrefix: "--diffs-token-",
      tokenizeMaxLineLength: 1000,
    })
    .tokens.map((line) =>
      line
        .map((token) => {
          const style = Object.entries(token.htmlStyle ?? {})
            .map(([property, value]) => `${property}:${value}`)
            .join(";");
          return style === ""
            ? escapeHtml(token.content)
            : `<span style="${escapeHtml(style)}">${escapeHtml(token.content)}</span>`;
        })
        .join(""),
    );
}

function highlightForLang(code: string, lang: string): readonly string[] | undefined {
  return highlightWithShiki(code, lang) ?? highlightCode(code, lang);
}

function highlightSnippet(
  code: string,
  lang: string,
  fallbackLang = "",
): readonly string[] | undefined {
  const resolved = normalizeLanguage(lang, fallbackLang);
  if (resolved === "") return undefined;

  return (
    highlightForLang(code, resolved) ??
    (fallbackLang !== "" &&
    fallbackLang !== "text" &&
    fallbackLang !== "plaintext" &&
    fallbackLang !== resolved
      ? highlightForLang(code, fallbackLang)
      : undefined)
  );
}

export function splitHoverMarkdown(markdown: string): {
  readonly signature: { readonly code: string; readonly lang: string } | undefined;
  readonly body: string;
} {
  const normalized = markdown.replaceAll("\r\n", "\n");
  const fence = /^\s*```([^\n`]*)\n([\s\S]*?)\n```[ \t]*(?:\n|$)/u.exec(normalized);

  if (fence === null) return { signature: undefined, body: normalized.trim() };

  const rest = normalized
    .slice(fence[0].length)
    .replace(/^\s*(?:-{3,}|\*{3,}|_{3,})[ \t]*(?:\n|$)/u, "");

  return {
    signature: { lang: fence[1] ?? "", code: fence[2] ?? "" },
    body: rest.trim(),
  };
}

function styledTag(tag: string, className: string | undefined): (html: string) => string {
  const attribute = className === undefined ? "" : ` class="${className}"`;

  return (html) => `<${tag}${attribute}${html.slice(tag.length + 1)}`;
}

function transformDocCodeBlock(html: string): string {
  if (!html.startsWith(CODE_BLOCK_PREFIX)) return html;

  const preStart = html.indexOf("<pre");
  const preEnd = html.lastIndexOf("</pre>");

  if (preStart === -1 || preEnd === -1 || preEnd < preStart) return html;

  const preHtml = html
    .slice(preStart, preEnd + "</pre>".length)
    .replace(/\n(<\/span><\/code><\/pre>)$/u, "$1");
  const preClass = props(text.code, styles.docCodePre).className;
  const preClassAttr = preClass === undefined ? "" : ` class="${preClass}"`;
  const styledPre = `<pre data-nyte-code=""${preClassAttr}${preHtml.slice("<pre".length)}`;
  const frameClass = props(styles.docCodeFrame, hairline.ring).className;
  const frameClassAttr = frameClass === undefined ? "" : ` class="${frameClass}"`;

  return `<div data-nyte-scrollport=""${frameClassAttr}>${styledPre}</div>`;
}

export function transformDocLink(html: string): string {
  const openEnd = html.indexOf(">");
  const closeStart = html.lastIndexOf("</a>");

  if (openEnd === -1 || closeStart === -1 || closeStart < openEnd) return html;

  const openTag = html.slice(0, openEnd);
  const inner = html.slice(openEnd + 1, closeStart);
  const href = /\shref="([^"]*)"/u.exec(openTag)?.[1] ?? "";
  const external = /^https?:\/\//iu.test(href);
  const linkClass = props(intent.primary, styles.docLink).className;
  const linkClassAttr = linkClass === undefined ? "" : ` class="${linkClass}"`;
  const targetAttr = external ? ' target="_blank" rel="noopener noreferrer"' : "";
  const arrowClass = props(styles.docLinkArrow).className;
  const arrow = external
    ? `<span${arrowClass === undefined ? "" : ` class="${arrowClass}"`} aria-hidden="true">${EXTERNAL_LINK_ARROW_SVG}</span>`
    : "";

  return `${openTag}${linkClassAttr}${targetAttr}>${inner}${arrow}</a>`;
}

function docMarkdownPlugins(fallbackLang: string): MarkdownPlugins {
  const existing = docPluginsByLang.get(fallbackLang);
  if (existing !== undefined) return existing;

  const plugins: MarkdownPlugins = {
    code: {
      highlight({ code, language }) {
        const trimmed = code.endsWith("\n") ? code.slice(0, -1) : code;
        const lines = highlightSnippet(trimmed, language, fallbackLang);

        return lines === undefined ? null : lines.join("\n");
      },
    },
  };

  docPluginsByLang.set(fallbackLang, plugins);

  return plugins;
}

export function preventFocusSteal(event: SyntheticEvent): void {
  event.preventDefault();
  event.stopPropagation();
}

function formatDiagnosticOrigin(diagnostic: DiagnosticItem): string | null {
  const parts = [diagnostic.source, diagnostic.code].filter(
    (part): part is string => part !== null && part !== "",
  );

  return parts.length === 0 ? null : parts.join(" · ");
}

export function HighlightedSnippet({
  code,
  lang,
  fallbackLang = "",
}: {
  readonly code: string;
  readonly lang: string;
  readonly fallbackLang?: string;
}): ReactElement {
  const lines = highlightSnippet(code, lang, fallbackLang);

  if (lines === undefined) return <code data-nyte-code="">{code}</code>;

  return <code data-nyte-code="" dangerouslySetInnerHTML={{ __html: lines.join("\n") }} />;
}

export function DocumentationMarkdown({
  markdown,
  fallbackLang = "",
  folder,
  onOpenFileLink,
}: {
  readonly markdown: string;
  readonly fallbackLang?: string;
  readonly folder?: string;
  readonly onOpenFileLink?: (target: DefinitionTarget, inSplit: boolean) => void;
}): ReactElement {
  return (
    // oxlint-disable-next-line nyte-primitives/no-clickable-non-control -- delegates clicks from native links rendered by Words
    <div
      {...props(text.sm, styles.docs)}
      onClick={(event) => {
        if (!(event.target instanceof Element)) return;
        const href = event.target.closest("a[href]")?.getAttribute("href");
        if (href === null || href === undefined || !href.startsWith("file://")) return;
        event.preventDefault();
        if (folder === undefined || onOpenFileLink === undefined) return;
        const [uri, hash] = href.split("#", 2);
        if (uri === undefined) return;
        const relative = fileUriToRelative(uri, folder);
        if (relative === undefined) return;
        const lineMatch = hash === undefined ? null : /^L?(\d+)/iu.exec(hash);
        const line = lineMatch?.[1] === undefined ? 1 : Math.max(1, Number(lineMatch[1]));
        onOpenFileLink({ path: relative, line, column: 1 }, event.altKey);
      }}
    >
      <Markdown
        components={DOC_COMPONENTS}
        plugins={docMarkdownPlugins(fallbackLang)}
        controls={false}
        lineNumbers={false}
        urlTransform={defaultUrlTransform}
      >
        {markdown}
      </Markdown>
    </div>
  );
}

export function HoverPopupCard({
  anchor,
  contents,
  language,
  folder,
  diagnostics,
  quickFixes,
  loadingQuickFixes,
  runningActionId,
  onPickHoverAction,
  onHoverMoreActions,
  onOpenFileLink,
  onHoverEnter,
  onHoverLeave,
  onClose,
}: {
  readonly anchor: EditorPopupAnchor;
  readonly contents: string;
  readonly language: string;
  readonly folder: string | undefined;
  readonly diagnostics: readonly DiagnosticItem[];
  readonly quickFixes: readonly CodeActionItem[];
  readonly loadingQuickFixes: boolean;
  readonly runningActionId: string | null;
  readonly onPickHoverAction: ((action: CodeActionItem) => void) | undefined;
  readonly onHoverMoreActions: (() => void) | undefined;
  readonly onOpenFileLink: (target: DefinitionTarget, inSplit: boolean) => void;
  readonly onHoverEnter: () => void;
  readonly onHoverLeave: () => void;
  readonly onClose: () => void;
}): ReactElement {
  const parts = splitHoverMarkdown(contents);
  const fixes = selectQuickFixes(quickFixes);
  const inlineFixes = onPickHoverAction === undefined ? [] : fixes.slice(0, 2);
  const moreFixes = onHoverMoreActions !== undefined && fixes.length > inlineFixes.length;
  const hasDiagnostics = diagnostics.length > 0;

  return (
    <EditorPopup
      anchor={anchor}
      label={hasDiagnostics && contents === "" ? "Diagnostic details" : "Hover documentation"}
      onClose={onClose}
      onPointerEnter={onHoverEnter}
      onPointerLeave={onHoverLeave}
    >
      {hasDiagnostics && (
        <EditorPopupSection>
          <div {...props(styles.diagnosticsList)}>
            {diagnostics.map((diagnostic, index) => {
              const origin = formatDiagnosticOrigin(diagnostic);

              return (
                <div
                  key={`${diagnostic.severity}:${String(diagnostic.line)}:${String(diagnostic.column)}:${diagnostic.message}:${String(index)}`}
                  {...props(styles.diagnosticRow)}
                >
                  <span {...props(styles.diagnosticIcon)}>
                    <DiagnosticIcon severity={diagnostic.severity} size="sm" />
                  </span>
                  <div {...props(styles.diagnosticContent)}>
                    <p {...props(text.sm, styles.diagnosticMessage)}>{diagnostic.message}</p>
                    {origin !== null && (
                      <span {...props(text.xs, styles.diagnosticMeta)}>{origin}</span>
                    )}
                    {diagnostic.during !== undefined &&
                      duringText(diagnostic.during).map((line) => (
                        <p key={line} {...props(text.xs, styles.diagnosticDuring)}>
                          {line}
                        </p>
                      ))}
                  </div>
                </div>
              );
            })}
          </div>
          {(inlineFixes.length > 0 || loadingQuickFixes) && (
            <div {...props(styles.quickFixBar)}>
              {inlineFixes.map((action, index) => (
                <Button
                  key={action.id}
                  size="xs"
                  variant={index === 0 ? "solid" : "ghost"}
                  tone={index === 0 ? "primary" : "neutral"}
                  icon="lightbulb"
                  loading={runningActionId === action.id}
                  disabled={runningActionId !== null}
                  onMouseDown={preventFocusSteal}
                  onClick={() => onPickHoverAction?.(action)}
                >
                  {action.title}
                </Button>
              ))}
              {moreFixes && (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={runningActionId !== null}
                  onMouseDown={preventFocusSteal}
                  onClick={onHoverMoreActions}
                >
                  More Fixes…
                </Button>
              )}
              {loadingQuickFixes && (
                <span {...props(text.xs, styles.checkingFixes)}>
                  <Loader />
                  Checking fixes…
                </span>
              )}
            </div>
          )}
        </EditorPopupSection>
      )}
      {parts.signature !== undefined && (
        <EditorPopupSignature>
          <pre
            data-nyte-scrollport=""
            {...props(
              text.code,
              styles.signaturePre,
              parts.signature.code.includes("\n") && styles.signaturePreMultiline,
            )}
          >
            <HighlightedSnippet
              code={parts.signature.code}
              lang={parts.signature.lang}
              fallbackLang={language}
            />
          </pre>
        </EditorPopupSignature>
      )}
      {parts.body !== "" && (
        <EditorPopupSection>
          <DocumentationMarkdown
            markdown={parts.body}
            fallbackLang={language}
            folder={folder}
            onOpenFileLink={onOpenFileLink}
          />
        </EditorPopupSection>
      )}
    </EditorPopup>
  );
}

const styles = create({
  diagnosticsList: { display: "flex", flexDirection: "column", gap: space.s2 },
  diagnosticRow: { display: "flex", alignItems: "flex-start", gap: space.s2, minWidth: 0 },
  diagnosticIcon: {
    display: "inline-flex",
    alignItems: "center",
    height: type.leadingSm,
    flexShrink: 0,
  },
  diagnosticContent: {
    display: "flex",
    flexDirection: "column",
    gap: space.s0_5,
    flex: 1,
    minWidth: 0,
  },
  diagnosticMessage: {
    margin: 0,
    color: role.contentPrimary,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    userSelect: "text",
  },
  diagnosticDuring: { margin: 0, color: role.contentSecondary, overflowWrap: "anywhere" },
  diagnosticMeta: {
    color: role.contentTertiary,
    fontFamily: type.fontMono,
    overflowWrap: "anywhere",
  },
  quickFixBar: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.s1,
    paddingBlockStart: space.s1,
  },
  checkingFixes: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1,
    color: role.contentTertiary,
    paddingInline: space.s1,
  },
  signaturePre: {
    margin: 0,
    maxWidth: "100%",
    overflowX: "auto",
    color: role.contentPrimary,
    fontWeight: type.weightRegular,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    userSelect: "text",
  },
  signaturePreMultiline: { whiteSpace: "pre", overflowWrap: "normal" },
  docs: {
    minWidth: 0,
    maxWidth: "100%",
    color: role.contentSecondary,
    overflowWrap: "anywhere",
    userSelect: "text",
  },
  docParagraph: {
    marginBlockStart: { default: space.s1_5, ":first-child": 0 },
    marginBlockEnd: { default: space.s1_5, ":last-child": 0 },
    marginInline: 0,
  },
  docHeading: {
    marginBlockStart: { default: space.s2, ":first-child": 0 },
    marginBlockEnd: { default: space.s1, ":last-child": 0 },
    marginInline: 0,
    color: role.contentPrimary,
    fontWeight: type.weightSemibold,
  },
  docStrong: { color: role.contentPrimary, fontWeight: type.weightSemibold },
  docBlockquote: {
    marginInline: 0,
    marginBlockStart: { default: space.s1_5, ":first-child": 0 },
    marginBlockEnd: { default: space.s1_5, ":last-child": 0 },
    paddingInlineStart: space.s2_5,
    borderInlineStartWidth: 2,
    borderInlineStartStyle: "solid",
    borderInlineStartColor: role.strokeTertiary,
    color: role.contentSecondary,
  },
  docRule: {
    width: "100%",
    height: 1,
    marginBlock: space.s2,
    borderStyle: "none",
    backgroundColor: role.strokeQuaternary,
  },
  docCode: {
    paddingInline: space.s0_5,
    paddingBlock: space.px,
    borderRadius: radius.indicator,
    backgroundColor: role.bgMutedTranslucent,
    color: { default: role.contentPrimary, ":is(a code)": "inherit" },
    fontFamily: type.fontMono,
    fontSize: type.fontXs,
  },
  docCodeFrame: {
    position: "relative",
    maxWidth: "100%",
    marginBlockStart: { default: space.s1_5, ":first-child": 0 },
    marginBlockEnd: { default: space.s1_5, ":last-child": 0 },
    overflowX: "auto",
    overflowY: "hidden",
    borderRadius: radius.control,
    backgroundColor: role.bgMutedTranslucent,
  },
  docCodePre: {
    margin: 0,
    paddingBlock: space.s1_5,
    paddingInline: space.s2,
    color: role.contentPrimary,
    fontWeight: type.weightRegular,
    whiteSpace: "pre",
    width: "max-content",
    minWidth: "100%",
    userSelect: "text",
  },
  docLink: {
    color: role.contentAccent,
    fontWeight: type.weightMedium,
    cursor: appearance.cursorInteractive,
    textDecorationLine: {
      default: "none",
      ":hover": { [media.hover]: "underline" },
      ":focus-visible": "underline",
    },
    textDecorationThickness: "from-font",
    textUnderlinePosition: "from-font",
  },
  docLinkArrow: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    marginInlineStart: space.s0_5,
    verticalAlign: "middle",
    transform: "translateY(-0.06em)",
    opacity: 0.85,
  },
  docList: {
    marginBlock: space.s1,
    paddingInlineStart: space.s4,
    listStyleType: "revert",
  },
  docListItem: { marginBlock: space.s0_5, textWrap: "pretty" },
});

const DOC_COMPONENTS: Components = {
  p: styledTag("p", props(styles.docParagraph).className),
  h1: styledTag("h1", props(styles.docHeading).className),
  h2: styledTag("h2", props(styles.docHeading).className),
  h3: styledTag("h3", props(styles.docHeading).className),
  h4: styledTag("h4", props(styles.docHeading).className),
  h5: styledTag("h5", props(styles.docHeading).className),
  h6: styledTag("h6", props(styles.docHeading).className),
  strong: styledTag("strong", props(styles.docStrong).className),
  blockquote: styledTag("blockquote", props(styles.docBlockquote).className),
  hr: styledTag("hr", props(styles.docRule).className),
  a: transformDocLink,
  inlineCode: styledTag("code", props(styles.docCode).className),
  ul: styledTag("ul", props(styles.docList).className),
  ol: styledTag("ol", props(styles.docList).className),
  li: styledTag("li", props(styles.docListItem).className),
  div: transformDocCodeBlock,
};
