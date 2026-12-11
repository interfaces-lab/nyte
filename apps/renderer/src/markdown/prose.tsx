import "@fontsource-variable/jetbrains-mono/wght.css";
import "@nyte-ai/ui/words/styles.css";

import { props } from "@stylexjs/stylex";
import { createContext, use, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { fileTypeIconHtml, folderIconHtml } from "@nyte-ai/ui/file-type-icon";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { Tooltip, TooltipContent, tooltipTiming } from "@nyte-ai/ui/tooltip";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { defaultUrlTransform, Markdown } from "@nyte-ai/ui/words/react";
import type { Components } from "@nyte-ai/ui/words/react";
import { getShellBridge } from "../lib/shell-bridge.ts";
import {
  fileFromUrl,
  mentionFileAt,
  parseCitation,
  referenceTitle,
} from "../references/message-references.ts";
import type { MentionFile, MessageReference } from "../references/message-references.ts";
import { codeBlockStyles, proseStyles } from "./prose.stylex.ts";

const AGENT_LINK = "agent:";
const NO_FILES: readonly MentionFile[] = [];
const CODE_BLOCK = '<div data-markdown="code-block"';
const LINKED_CODE = "<code data-nyte-linked ";
const HTML_ESCAPE = /[&"<>]/gu;
const HTML_ENTITY = /&(?:amp|lt|gt|quot|#39);/gu;

const ENTITIES = new Map([
  ["&amp;", "&"],
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&#39;", "'"],
]);

type FileReference = Extract<MessageReference, { readonly kind: "file" }>;

export interface ProseFileTarget {
  readonly path: string;
  readonly lines?: { readonly start: number; readonly end: number };
}

export interface ProseContextValue {
  readonly files?: readonly MentionFile[];
  readonly cwd?: string;
  readonly onOpenFile?: (target: ProseFileTarget) => void;
  readonly onOpenUrl?: (url: string) => void;
  readonly onOpenAgent?: (chatId: string) => void;
}

export const ProseContext = createContext<ProseContextValue>({});

export function ProseProvider({
  value,
  children,
}: {
  readonly value: ProseContextValue;
  readonly children: ReactNode;
}): ReactElement {
  return <ProseContext value={value}>{children}</ProseContext>;
}

function escapeHtmlAttr(char: string): string {
  switch (char) {
    case "&":
      return "&amp;";
    case '"':
      return "&quot;";
    case "<":
      return "&lt;";
    default:
      return "&gt;";
  }
}

function decodeHtml(text: string): string {
  return text.includes("&")
    ? text.replaceAll(HTML_ENTITY, (entity) => ENTITIES.get(entity) ?? entity)
    : text;
}

function safeDecode(text: string): string {
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
}

function styled(tag: string, style: { readonly className?: string }): (html: string) => string {
  const className = style.className ?? "";
  const attribute = className.length > 0 ? ` class="${className}"` : "";

  return (html) => `<${tag}${attribute}${html.slice(tag.length + 1)}`;
}

function attribute(tag: string, name: string): string {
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

function looksLikePath(raw: string): boolean {
  if (raw.length === 0 || /\s/u.test(raw)) return false;
  if (/^[a-z][a-z\d+.-]*:/iu.test(raw)) return false;

  return (
    raw.includes("/") ||
    /^[A-Za-z0-9._-]+\.(?:tsx?|jsx?|mjs|cjs|go|rs|py|json|md|css|html|ya?ml|toml|sh|sql|txt)$/u.test(
      raw,
    )
  );
}

export function inlineCodeReference(
  raw: string,
  files: readonly MentionFile[],
  cwd?: string,
): FileReference | undefined {
  const trimmed = raw.trim();

  if (trimmed === "" || trimmed.length > 320 || /[\r\n]/u.test(trimmed)) return undefined;

  const cited = parseCitation(trimmed);
  const candidate = cited.path.replace(/^\.\//u, "").replace(/\/+$/u, "");

  if (candidate === "") return undefined;

  const matched = files.find(
    (file) =>
      file.path === cited.path ||
      file.displayPath.replace(/\/+$/u, "") === candidate ||
      file.label === candidate,
  );

  if (matched !== undefined) {
    return {
      kind: "file",
      file: matched,
      ...(cited.lines !== null ? { lines: cited.lines } : {}),
    };
  }

  if (cited.lines !== null || (files.length === 0 && looksLikePath(candidate))) {
    const absolute =
      cited.path.startsWith("/") || cwd === undefined
        ? cited.path
        : `${cwd.replace(/\/+$/u, "")}/${candidate}`;
    const kind = cited.path.endsWith("/") ? "folder" : "file";

    return {
      kind: "file",
      file: mentionFileAt(absolute, kind, cwd),
      ...(cited.lines !== null ? { lines: cited.lines } : {}),
    };
  }

  return undefined;
}

export function linkReference(
  href: string,
  files: readonly MentionFile[],
  cwd?: string,
): FileReference | undefined {
  if (/^[a-z][a-z\d+-]*:/iu.test(href) && !href.startsWith("file:")) return undefined;

  if (href.startsWith("file:")) {
    const range = /#L([0-9]+)(?:-L?([0-9]+))?$/u.exec(href);
    const baseUrl = range === null ? href : href.slice(0, range.index);
    const file = fileFromUrl(baseUrl);

    if (file === undefined) return undefined;

    if (range === null) return { kind: "file", file };
    const start = Number(range[1]);
    const end = Number(range[2] ?? start);

    return { kind: "file", file, lines: { start, end: end >= start ? end : start } };
  }

  if (href.startsWith("/")) {
    const cited = parseCitation(safeDecode(href));
    const kind = cited.path.endsWith("/") ? "folder" : "file";

    return {
      kind: "file",
      file: mentionFileAt(cited.path, kind, cwd),
      ...(cited.lines !== null ? { lines: cited.lines } : {}),
    };
  }

  return inlineCodeReference(safeDecode(href), files, cwd);
}

const inlineCodeClass = props(proseStyles.inlineCode).className ?? "";

const citedCodeClass = [
  ...new Set(
    `${inlineCodeClass} ${props(intent.primary, proseStyles.link).className ?? ""}`
      .split(" ")
      .filter((name) => name !== ""),
  ),
].join(" ");

const iconClass = props(proseStyles.linkIcon).className ?? "";
const codeFigureClass = props(codeBlockStyles.figure).className ?? "";
const codeScrollClass = props(codeBlockStyles.scroll).className ?? "";
const codePreClass = props(text.code, codeBlockStyles.pre).className ?? "";
const tableWrapClass = props(proseStyles.tableWrap, hairline.ring).className ?? "";
const tableClass = props(proseStyles.table).className ?? "";
const headerCellClass = props(proseStyles.cell, proseStyles.headerCell).className ?? "";
const cellClass = props(proseStyles.cell).className ?? "";
const imageClass = props(proseStyles.image).className ?? "";
const webLink = styled("a", props(intent.primary, proseStyles.link, proseStyles.webLink));
const agentLinkClass = props(intent.primary, proseStyles.link).className ?? "";

function citationAttributes(reference: FileReference): string {
  const tip = (referenceTitle(reference) ?? "").replaceAll(HTML_ESCAPE, escapeHtmlAttr);
  const path = reference.file.path.replaceAll(HTML_ESCAPE, escapeHtmlAttr);
  const lines =
    reference.lines === undefined
      ? ""
      : ` data-line-start="${String(reference.lines.start)}" data-line-end="${String(reference.lines.end)}"`;

  return ` data-citation="${reference.file.kind}" data-path="${path}"${lines} data-tip="${tip}"`;
}

function citationIcon(reference: FileReference): string {
  const icon =
    reference.file.kind === "folder" ? folderIconHtml() : fileTypeIconHtml(reference.file.path);

  return `<span class="${iconClass}" aria-hidden="true">${icon}</span>`;
}

function linkHook(html: string, files: readonly MentionFile[], cwd?: string): string {
  const tag = html.slice(0, html.indexOf(">"));
  const href = attribute(tag, "href");
  const inner = html.slice(tag.length + 1, html.lastIndexOf("</a>"));

  if (href.startsWith(`#${AGENT_LINK}`)) {
    const chatId = href.slice(AGENT_LINK.length + 1);

    if (chatId === "") return inner;

    return `<a href="${href}" data-citation="agent" data-agent-chat="${chatId.replaceAll(HTML_ESCAPE, escapeHtmlAttr)}" class="${agentLinkClass}">${inner}</a>`;
  }

  const linked = webLink(`${tag}>${inner.replaceAll("<code ", LINKED_CODE)}</a>`);
  const reference = href === "" ? undefined : linkReference(decodeHtml(href), files, cwd);

  if (reference?.kind !== "file") return linked;
  const open = linked.indexOf(">");

  return `${linked.slice(0, open)}${citationAttributes(reference)}>${citationIcon(reference)}${linked.slice(open + 1)}`;
}

function codeHook(html: string, files: readonly MentionFile[], cwd?: string): string {
  const open = html.indexOf(">");
  const rest = html.slice(open);
  const reference = html.startsWith(LINKED_CODE)
    ? undefined
    : inlineCodeReference(decodeHtml(html.slice(open + 1, html.lastIndexOf("</code>"))), files, cwd);

  if (reference?.kind !== "file") return `<code class="${inlineCodeClass}"${html.slice(5)}`;

  return `<code class="${citedCodeClass}"${html.slice(5, open)}${citationAttributes(reference)}>${citationIcon(reference)}${rest.slice(1)}`;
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

function tableHook(html: string): string {
  const styledTable =
    tableClass.length > 0 ? `<table class="${tableClass}"${html.slice(6)}` : html;

  return `<div data-prose-table class="${tableWrapClass}">${styledTable}</div>`;
}

function imageHook(html: string): string {
  const src = attribute(html, "src");
  const alt = attribute(html, "alt");

  if (src === "") return `<span class="${props(proseStyles.imageLabel).className ?? ""}">${alt || "image"}</span>`;

  return `<img class="${imageClass}"${html.slice(4)}`;
}

function filePath(url: string): string {
  const parsed = URL.parse(url);

  return parsed === null ? "" : `${parsed.pathname}${parsed.hash}`;
}

const urlTransform = (url: string): string | null | undefined =>
  url.startsWith(AGENT_LINK)
    ? `#${url}`
    : defaultUrlTransform(url.startsWith("file:") ? filePath(url) : url);

const componentsCache = new WeakMap<readonly MentionFile[], Map<string, Components>>();

function proseComponents(files: readonly MentionFile[], cwd?: string): Components {
  const cwdKey = cwd ?? "";
  let byCwd = componentsCache.get(files);

  if (byCwd === undefined) {
    byCwd = new Map();
    componentsCache.set(files, byCwd);
  }

  const cached = byCwd.get(cwdKey);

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
    a: (html: string) => linkHook(html, files, cwd),
    inlineCode: (html: string) => codeHook(html, files, cwd),
    pre: styled("pre", props(codeBlockStyles.pre)),
    ul: styled("ul", props(proseStyles.list)),
    ol: styled("ol", props(proseStyles.list)),
    li: styled("li", props(proseStyles.listItem)),
    input: styled("input", props(proseStyles.taskCheckbox)),
    blockquote: styled("blockquote", props(proseStyles.blockquote)),
    hr: styled("hr", props(proseStyles.rule)),
    div: codeBlockHook,
    img: imageHook,
    th: styled("th", { className: headerCellClass }),
    td: styled("td", { className: cellClass }),
    table: tableHook,
  };

  byCwd.set(cwdKey, built);

  return built;
}

interface Tip {
  readonly anchor: HTMLElement;
  readonly text: string;
  readonly side: "top" | "bottom";
}

function tipFor(target: EventTarget): Tip | undefined {
  if (!(target instanceof Element)) return undefined;
  const anchor = target.closest<HTMLElement>("[data-citation], a[href]");

  if (anchor === null) return undefined;
  const cited = anchor.dataset["tip"];

  if (cited !== undefined && cited !== "") return { anchor, text: cited, side: "top" };
  const href = anchor.getAttribute("href") ?? "";

  return href === "" || href.startsWith("#") ? undefined : { anchor, text: href, side: "bottom" };
}

function citationTargetFromElement(element: HTMLElement): ProseFileTarget | undefined {
  const path = element.dataset["path"];

  if (path === undefined || path === "") return undefined;
  const start = Number(element.dataset["lineStart"]);
  const end = Number(element.dataset["lineEnd"]);

  if (Number.isFinite(start) && start > 0) {
    return { path, lines: { start, end: Number.isFinite(end) && end >= start ? end : start } };
  }

  return { path };
}

export interface ProseProps {
  readonly markdown?: string;
  readonly text?: string;
  readonly streaming?: boolean;
  readonly files?: readonly MentionFile[];
  readonly cwd?: string;
  readonly onOpenFile?: (target: ProseFileTarget) => void;
  readonly onOpenUrl?: (url: string) => void;
  readonly onOpenAgent?: (chatId: string) => void;
}

export function Prose({
  markdown,
  text,
  streaming = false,
  files: filesProp,
  cwd: cwdProp,
  onOpenFile: onOpenFileProp,
  onOpenUrl: onOpenUrlProp,
  onOpenAgent: onOpenAgentProp,
}: ProseProps): ReactElement {
  const context = use(ProseContext);
  const files = filesProp ?? context.files ?? NO_FILES;
  const cwd = cwdProp ?? context.cwd;
  const onOpenFile = onOpenFileProp ?? context.onOpenFile;
  const onOpenUrl = onOpenUrlProp ?? context.onOpenUrl;
  const onOpenAgent = onOpenAgentProp ?? context.onOpenAgent;

  const content = markdown ?? text ?? "";
  const [tip, setTip] = useState<Tip | undefined>(undefined);
  const timer = useRef<number | undefined>(undefined);
  const closedAt = useRef(0);

  useMountEffect(() => () => window.clearTimeout(timer.current));

  const schedule = (next: Tip | undefined, delay: number): void => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (next === undefined) closedAt.current = performance.now();
      setTip(next);
    }, delay);
  };

  const enter = (target: EventTarget): void => {
    const next = tipFor(target);

    if (next === undefined || next.anchor === tip?.anchor) return;
    const recent =
      tip !== undefined || performance.now() - closedAt.current < tooltipTiming.timeout;

    schedule(next, recent ? 0 : tooltipTiming.delay);
  };

  const leave = (target: EventTarget, related: EventTarget | null): void => {
    const anchor = tipFor(target)?.anchor;

    if (anchor === undefined || (related instanceof Node && anchor.contains(related))) return;
    schedule(undefined, tooltipTiming.closeDelay);
  };

  const handleClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (!(event.target instanceof Element)) return;

    const agentLink = event.target.closest<HTMLElement>("[data-agent-chat]");
    const agentChat = agentLink?.dataset["agentChat"];

    if (agentChat !== undefined && agentChat !== "") {
      event.preventDefault();
      onOpenAgent?.(agentChat);

      return;
    }

    const cited = event.target.closest<HTMLElement>("[data-citation]");

    if (cited !== null && onOpenFile !== undefined) {
      const target = citationTargetFromElement(cited);

      if (target !== undefined) {
        event.preventDefault();
        onOpenFile(target);

        return;
      }
    }

    const anchor = event.target.closest("a[href]");
    const href = anchor?.getAttribute("href");

    if (href === undefined || href === null) return;

    if (href.startsWith("#")) {
      event.preventDefault();
      event.target.ownerDocument
        .getElementById(href.slice(1))
        ?.scrollIntoView({ block: "center" });

      return;
    }

    if (href.startsWith("http:") || href.startsWith("https:")) {
      event.preventDefault();

      if (onOpenUrl !== undefined) {
        onOpenUrl(href);
      } else {
        void getShellBridge()
          .openExternal(href)
          .catch(() => undefined);
      }
    }
  };

  return (
    <div
      {...props(proseStyles.root)}
      onClick={handleClick}
      onPointerOver={(event) => enter(event.target)}
      onPointerOut={(event) => leave(event.target, event.relatedTarget)}
      onFocus={(event) => enter(event.target)}
      onBlur={(event) => leave(event.target, event.relatedTarget)}
    >
      <Markdown
        mode={streaming ? "streaming" : "static"}
        isAnimating={streaming}
        animated={streaming}
        components={proseComponents(files, cwd)}
        controls={false}
        lineNumbers={false}
        urlTransform={urlTransform}
      >
        {content}
      </Markdown>
      <Tooltip
        open={tip !== undefined}
        onOpenChange={(open, details) => {
          if (!open && details.reason === "escape-key") setTip(undefined);
        }}
      >
        {tip !== undefined && (
          <TooltipContent anchor={tip.anchor} side={tip.side}>
            {tip.text}
          </TooltipContent>
        )}
      </Tooltip>
    </div>
  );
}
