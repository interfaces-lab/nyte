import "@fontsource-variable/jetbrains-mono/wght.css";
import "@nyte-ai/ui/words/styles.css";

import { fileTypeIconHtml, folderIconHtml } from "@nyte-ai/ui/file-type-icon";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { defaultUrlTransform, Markdown } from "@nyte-ai/ui/words/react";
import type { Components } from "@nyte-ai/ui/words/react";
import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { codeBlockStyles, proseStyles } from "./prose.stylex.ts";

const CODE_BLOCK = '<div data-markdown="code-block"';
const LINKED_CODE = "<code data-nyte-linked ";
const HTML_ESCAPE = /[&"<>]/gu;
const HTML_ENTITY = /&(?:amp|lt|gt|quot|#39);/gu;
const FILE_EXT_RE =
  /^[A-Za-z0-9._-]+\.(?:tsx?|jsx?|mjs|cjs|go|rs|py|json|md|css|html|ya?ml|toml|sh|sql|txt)$/u;
const CITATION_RE = /^(.+?)(?::([0-9]+)(?:-([0-9]+))?|#L([0-9]+)(?:-L?([0-9]+))?)$/u;

const ENTITIES = new Map([
  ["&amp;", "&"],
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&#39;", "'"],
]);

interface CitedPath {
  readonly path: string;
  readonly folder: boolean;
  readonly lines?: { readonly start: number; readonly end: number };
}

export interface ProseFileTarget {
  readonly path: string;
  readonly lines?: { readonly start: number; readonly end: number };
}

export interface ProseProps {
  readonly markdown: string;
  readonly streaming?: boolean;
  readonly cwd?: string;
  readonly onOpenFile?: (target: ProseFileTarget) => void;
  readonly onOpenUrl?: (url: string) => void;
}

function escapeHtmlAttr(char: string): string {
  if (char === "&") return "&amp;";
  if (char === '"') return "&quot;";
  if (char === "<") return "&lt;";
  return "&gt;";
}

function decodeHtml(value: string): string {
  return value.includes("&")
    ? value.replaceAll(HTML_ENTITY, (entity) => ENTITIES.get(entity) ?? entity)
    : value;
}

function styled(tag: string, style: { readonly className?: string }): (html: string) => string {
  const className = style.className ?? "";
  const attr = className.length > 0 ? ` class="${className}"` : "";
  return (html) => `<${tag}${attr}${html.slice(tag.length + 1)}`;
}

function readAttr(tag: string, name: string): string {
  const needle = `${name}="`;
  let at = tag.indexOf(needle);
  while (at > 0) {
    const before = tag.charCodeAt(at - 1);
    if (before === 32 || before === 9 || before === 10 || before === 13) {
      const start = at + needle.length;
      const end = tag.indexOf('"', start);
      return end === -1 ? "" : tag.slice(start, end);
    }
    at = tag.indexOf(needle, at + 1);
  }
  return "";
}

function parseCitedPath(raw: string, cwd?: string): CitedPath | undefined {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed.length > 320 || /\s/u.test(trimmed)) return undefined;
  if (/^[a-z][a-z\d+.-]*:/iu.test(trimmed)) return undefined;

  const match = CITATION_RE.exec(trimmed);
  const base = (match?.[1] ?? trimmed).replace(/^\.\//u, "");
  const clean = base.replace(/\/+$/u, "");
  if (clean === "") return undefined;

  const start = match !== null ? Number(match[2] ?? match[4]) : Number.NaN;
  const end = match !== null ? Number(match[3] ?? match[5] ?? start) : Number.NaN;
  const hasLines = Number.isFinite(start) && start > 0;

  if (!hasLines && !clean.includes("/") && !FILE_EXT_RE.test(clean)) return undefined;

  const absolute =
    base.startsWith("/") || cwd === undefined ? clean : `${cwd.replace(/\/+$/u, "")}/${clean}`;

  return {
    path: absolute,
    folder: base.endsWith("/"),
    ...(hasLines
      ? { lines: { start, end: Number.isFinite(end) && end >= start ? end : start } }
      : {}),
  };
}

const inlineCodeClass = props(proseStyles.inlineCode).className ?? "";
const citedCodeClass =
  props(proseStyles.inlineCode, intent.primary, proseStyles.citation).className ?? "";
const citationLinkClass = props(proseStyles.citationLink, focus.ring).className ?? "";
const iconClass = props(proseStyles.linkIcon).className ?? "";
const codeFigureClass = props(codeBlockStyles.figure).className ?? "";
const codeScrollClass = props(codeBlockStyles.scroll).className ?? "";
const codePreClass = props(text.code, codeBlockStyles.pre).className ?? "";
const tableWrapClass = props(proseStyles.tableWrap, hairline.ring).className ?? "";
const tableClass = props(proseStyles.table).className ?? "";
const headerCellClass = props(proseStyles.cell, proseStyles.headerCell).className ?? "";
const cellClass = props(proseStyles.cell).className ?? "";
const imageClass = props(proseStyles.image).className ?? "";
const webLink = styled("a", props(intent.primary, proseStyles.link));

function citationAttrs(cited: CitedPath): string {
  const escaped = cited.path.replaceAll(HTML_ESCAPE, escapeHtmlAttr);
  const lines =
    cited.lines === undefined
      ? ""
      : ` data-line-start="${String(cited.lines.start)}" data-line-end="${String(cited.lines.end)}"`;
  return ` data-citation="${cited.folder ? "folder" : "file"}" data-path="${escaped}"${lines}`;
}

function citationIconHtml(cited: CitedPath): string {
  const icon = cited.folder ? folderIconHtml() : fileTypeIconHtml(cited.path);
  return `<span class="${iconClass}" aria-hidden="true">${icon}</span>`;
}

function codeBlockHook(html: string): string {
  if (!html.startsWith(CODE_BLOCK)) return html;
  const preStart = html.indexOf("<pre");
  const preEnd = html.lastIndexOf("</pre>");
  if (preStart === -1 || preEnd === -1) {
    return codeFigureClass.length > 0 ? `<div class="${codeFigureClass}"${html.slice(4)}` : html;
  }
  const pre = html.slice(preStart, preEnd + "</pre>".length);
  const styledPre =
    codePreClass.length > 0 ? pre.replace("<pre", `<pre class="${codePreClass}"`) : pre;
  return `<figure class="${codeFigureClass}"><div data-nyte-scrollport class="${codeScrollClass}">${styledPre}</div></figure>`;
}

const componentsCache = new Map<string, Components>();

function proseComponents(cwd?: string): Components {
  const key = cwd ?? "";
  const cached = componentsCache.get(key);
  if (cached !== undefined) return cached;

  const built: Components = {
    p: styled("p", props(proseStyles.paragraph)),
    h1: styled("h1", props(proseStyles.heading, proseStyles.h1)),
    h2: styled("h2", props(proseStyles.heading, proseStyles.h2)),
    h3: styled("h3", props(proseStyles.heading, proseStyles.h3)),
    h4: styled("h4", props(proseStyles.heading, proseStyles.h4)),
    h5: styled("h5", props(proseStyles.heading, proseStyles.h5)),
    h6: styled("h6", props(proseStyles.heading, proseStyles.h6)),
    strong: styled("strong", props(proseStyles.strong)),
    a: (html: string) => {
      const openEnd = html.indexOf(">");
      const tag = html.slice(0, openEnd);
      const inner = html.slice(openEnd + 1, html.lastIndexOf("</a>"));
      return webLink(`${tag}>${inner.replaceAll("<code ", LINKED_CODE)}</a>`);
    },
    inlineCode: (html: string) => {
      const openEnd = html.indexOf(">");
      if (html.startsWith(LINKED_CODE)) return `<code class="${inlineCodeClass}"${html.slice(5)}`;
      const content = decodeHtml(html.slice(openEnd + 1, html.lastIndexOf("</code>")));
      const cited = parseCitedPath(content, cwd);
      if (cited === undefined) return `<code class="${inlineCodeClass}"${html.slice(5)}`;
      return `<a href="#" class="${citationLinkClass}"${citationAttrs(cited)}><code class="${citedCodeClass}"${html.slice(5, openEnd)}>${citationIconHtml(cited)}${html.slice(openEnd + 1)}</a>`;
    },
    pre: styled("pre", props(codeBlockStyles.pre)),
    ul: styled("ul", props(proseStyles.list, proseStyles.unorderedList)),
    ol: styled("ol", props(proseStyles.list, proseStyles.orderedList)),
    li: styled("li", props(proseStyles.listItem)),
    input: styled("input", props(proseStyles.taskCheckbox)),
    blockquote: styled("blockquote", props(proseStyles.blockquote)),
    hr: styled("hr", props(proseStyles.rule)),
    div: codeBlockHook,
    img: (html: string) => {
      const src = readAttr(html, "src");
      const alt = readAttr(html, "alt");
      if (src === "") {
        return `<span class="${props(proseStyles.imageLabel).className ?? ""}">${alt || "image"}</span>`;
      }
      return `<img class="${imageClass}"${html.slice(4)}`;
    },
    th: styled("th", { className: headerCellClass }),
    td: styled("td", { className: cellClass }),
    table: (html: string) => {
      const styledTable =
        tableClass.length > 0 ? `<table class="${tableClass}"${html.slice(6)}` : html;
      return `<div data-prose-table class="${tableWrapClass}">${styledTable}</div>`;
    },
  };

  componentsCache.set(key, built);
  return built;
}

export function Prose({
  markdown,
  streaming = false,
  cwd,
  onOpenFile,
  onOpenUrl,
}: ProseProps): ReactElement {
  const handleClick = (event: MouseEvent): void => {
    if (!(event.target instanceof Element)) return;

    const cited = event.target.closest<HTMLElement>("[data-citation]");
    if (cited !== null && onOpenFile !== undefined) {
      event.preventDefault();
      const { path = "", lineStart, lineEnd } = cited.dataset;
      onOpenFile(
        lineStart === undefined
          ? { path }
          : { path, lines: { start: Number(lineStart), end: Number(lineEnd) } },
      );
      return;
    }

    const href = event.target.closest("a[href]")?.getAttribute("href") ?? "";
    if (!href.startsWith("http:") && !href.startsWith("https:")) return;

    event.preventDefault();
    if (onOpenUrl !== undefined) {
      onOpenUrl(href);
    } else {
      void getShellBridge()
        .openExternal(href)
        .catch(() => undefined);
    }
  };

  return (
    <div
      {...props(proseStyles.root)}
      ref={(root) => {
        root?.addEventListener("click", handleClick);
        return () => root?.removeEventListener("click", handleClick);
      }}
    >
      <Markdown
        mode={streaming ? "streaming" : "static"}
        isAnimating={streaming}
        animated={streaming}
        components={proseComponents(cwd)}
        controls={false}
        lineNumbers={false}
        urlTransform={defaultUrlTransform}
      >
        {markdown}
      </Markdown>
    </div>
  );
}
