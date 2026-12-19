import { props } from "@stylexjs/stylex";
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { createPortal } from "react-dom";

import { fileTypeIconHtml, folderIconHtml } from "../file-type-icon.tsx";
import { intent } from "../surface-theme.ts";
import { Tooltip, TooltipContent, tooltipTiming } from "../tooltip.tsx";
import { useMountEffect } from "../use-mount-effect.ts";
import { defaultUrlTransform, Markdown as Words } from "../words/react.ts";
import type { Components } from "../words/react.ts";
import { CodeBlock } from "./code-block.tsx";
import { MermaidDiagram } from "./mermaid.tsx";
import { proseStyles } from "./prose-styles.ts";
import { MarkdownTable } from "./table.tsx";
import type { MarkdownCell, MarkdownRow } from "./table.tsx";

/** A place in a file or folder that a {@linkcode Markdown} citation opens. */
export interface MarkdownFileTarget {
  /** The path of the file or folder. */
  readonly path: string;
  /** The lines the citation points at, counted from 1 and inclusive. Absent for a whole file. */
  readonly lines?: { readonly start: number; readonly end: number };
}

/** A file or folder that a link or a code span in {@linkcode Markdown} names, as `citeFile` finds it. */
export interface MarkdownFile extends MarkdownFileTarget {
  /** Whether the citation shows a file's icon or a folder's. */
  readonly kind: "file" | "folder";
  /** What the citation's tooltip says, such as the path and its lines. */
  readonly title: string;
}

/** The props of {@linkcode Markdown}. */
export interface MarkdownProps {
  /** The Markdown to draw. */
  readonly children: string;
  /** Marks Markdown that is still arriving, so new text fades in and open code blocks keep highlighting. */
  readonly streaming?: boolean;
  /**
   * Finds the file or folder a link's target or a code span's text names. What it finds draws as
   * a citation with the file's icon and opens through `onOpenFile`. When it changes, such as when a
   * folder's files arrive, the drawn Markdown cites its paths again in place.
   */
  readonly citeFile?: (target: string, from: "link" | "code") => MarkdownFile | undefined;
  /** Opens a cited file or folder. */
  readonly onOpenFile?: (target: MarkdownFileTarget) => void;
  /** Opens an `http` or `https` link. Without it, a click on a link follows it as the browser does. */
  readonly onOpenUrl?: (url: string) => void;
  /**
   * Link schemes the app draws itself, each with the function that draws one link. A link to
   * `agent:abc` with `schemes={{ agent: draw }}` renders `draw({ target: "abc", label })` in place.
   */
  readonly schemes?: Readonly<
    Record<string, (link: { readonly target: string; readonly label: string }) => ReactNode>
  >;
}

const NO_SCHEMES: NonNullable<MarkdownProps["schemes"]> = {};

const CODE_BLOCK = '<div data-markdown="code-block"';

const ISLAND = "[data-nyte-island]";

const OPAQUE_ISLAND = '[data-nyte-island]:not([data-nyte-island="table"])';

const LINKED_CODE = "<code data-nyte-linked ";

const CITE_CODE = "data-nyte-cite";

const CITE_LINK = "data-nyte-cite-link";

type CiteFile = NonNullable<MarkdownProps["citeFile"]>;

const noCitations: CiteFile = () => undefined;

function styled(tag: string, style: { readonly className?: string }): (html: string) => string {
  const attribute = ` class="${style.className ?? ""}"`;

  return (html) => `<${tag}${attribute}${html.slice(tag.length + 1)}`;
}

const tableHostClass = props(proseStyles.tableHost).className ?? "";

const slotClass = props(proseStyles.codeSlot).className ?? "";

const inlineCodeClass = props(proseStyles.inlineCode).className ?? "";

const citedCodeClass =
  props(proseStyles.inlineCode, intent.primary, proseStyles.citation).className ?? "";

const iconClass = props(proseStyles.linkIcon).className ?? "";

const webLink = styled("a", props(intent.primary, proseStyles.link, proseStyles.webLink));

function fileCitations(initial: CiteFile, schemes: readonly string[]) {
  let current = initial;
  const cite: CiteFile = (target, from) => current(target, from);

  return {
    current: (): CiteFile => current,
    setCiteFile: (next: CiteFile): void => {
      current = next;
    },
    cite,
    components: proseComponents(cite, schemes),
    urlTransform: (url: string): string | null | undefined =>
      schemes.some((scheme) => url.startsWith(`${scheme}:`))
        ? `#${url}`
        : defaultUrlTransform(url.startsWith("file:") ? filePath(url) : url),
  };
}

// WARNING: cite paths in the HTML Words writes. Words strips whatever is patched onto a streaming block.
function proseComponents(cite: CiteFile, schemes: readonly string[]): Components {
  return {
    p: styled("p", props(proseStyles.paragraph)),
    h1: styled("h1", props(proseStyles.heading, proseStyles.h1)),
    h2: styled("h2", props(proseStyles.heading, proseStyles.h2)),
    h3: styled("h3", props(proseStyles.heading, proseStyles.h3)),
    h4: styled("h4", props(proseStyles.heading, proseStyles.h4)),
    h5: styled("h5", props(proseStyles.heading, proseStyles.h5)),
    h6: styled("h6", props(proseStyles.heading, proseStyles.h6)),
    strong: styled("strong", props(proseStyles.strong)),
    // WARNING: keep `a` before `inlineCode`, so code inside a link is marked and stays uncited.
    a: (html: string) => linkHook(html, cite, schemes),
    inlineCode: (html: string) => codeHook(html, cite),
    ul: styled("ul", props(proseStyles.list, proseStyles.unorderedList)),
    ol: styled("ol", props(proseStyles.list, proseStyles.orderedList)),
    li: styled("li", props(proseStyles.listItem)),
    input: styled("input", props(proseStyles.taskCheckbox)),
    blockquote: styled("blockquote", props(proseStyles.blockquote)),
    hr: styled("hr", props(proseStyles.rule)),
    div: codeBlockIsland,
    img: imageIsland,
    // WARNING: keep `table` last. Words applies components in order, so its cells arrive styled.
    table: tableIsland,
  } satisfies Components;
}

function filePath(url: string): string {
  const parsed = URL.parse(url);

  return parsed === null ? "" : `${parsed.pathname}${parsed.hash}`;
}

/**
 * Draws Markdown as a message: headings, lists, quotes, links, highlighted code blocks, tables
 * and Mermaid diagrams. It can stream, and it can turn the paths a message names into citations
 * that open the file.
 */
export function Markdown({
  children,
  streaming = false,
  citeFile = noCitations,
  onOpenFile,
  onOpenUrl,
  schemes = NO_SCHEMES,
}: MarkdownProps): ReactElement {
  const [islands, setIslands] = useState<readonly MountedIsland[]>([]);
  const [watcher] = useState(() => watchIslands(setIslands));
  const root = useRef<HTMLDivElement | null>(null);
  const [citing] = useState(() => fileCitations(citeFile, Object.keys(schemes)));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the files a path names can arrive after the Markdown has drawn; its paths are cited again in place, before paint, without drawing it again
  useLayoutEffect(() => {
    if (citing.current() === citeFile) return;
    citing.setCiteFile(citeFile);
    if (root.current !== null) citeFiles(root.current, citing.cite);
  }, [citing, citeFile]);
  const [tip, setTip] = useState<Tip>();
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

  return (
    // oxlint-disable-next-line nyte-primitives/no-clickable-non-control -- delegates clicks from the native links and file paths that Words renders inside
    <div
      ref={(element) => {
        root.current = element;

        return element === null ? undefined : watcher.attach(element);
      }}
      {...props(proseStyles.root)}
      onClick={(event) => {
        const action = clickAction(event.target, onOpenFile, onOpenUrl);

        if (action === undefined) return;
        event.preventDefault();
        action();
      }}
      onPointerOver={(event) => enter(event.target)}
      onPointerOut={(event) => leave(event.target, event.relatedTarget)}
      onFocus={(event) => enter(event.target)}
      onBlur={(event) => leave(event.target, event.relatedTarget)}
    >
      <Words
        isAnimating={streaming}
        animated
        components={citing.components}
        controls={false}
        lineNumbers={false}
        urlTransform={citing.urlTransform}
      >
        {children}
      </Words>
      {islands.map((mounted) =>
        createPortal(
          <IslandContent island={mounted.island} schemes={schemes} />,
          mounted.container,
          mounted.key,
        ),
      )}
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

type Island =
  | {
      readonly kind: "code";
      readonly code: string;
      readonly language: string;
      readonly open: boolean;
    }
  | {
      readonly kind: "link";
      readonly scheme: string;
      readonly target: string;
      readonly label: string;
    }
  | { readonly kind: "image"; readonly src: string; readonly alt: string }
  | {
      readonly kind: "table";
      readonly head: MarkdownRow;
      readonly rows: readonly MarkdownRow[];
    };

interface MountedIsland {
  readonly key: string;
  readonly container: HTMLElement;
  readonly island: Island;
  readonly signature: string;
}

interface Tip {
  readonly anchor: HTMLElement;
  readonly text: string;
  readonly side: "top" | "bottom";
}

function IslandContent({
  island,
  schemes,
}: {
  readonly island: Island;
  readonly schemes: NonNullable<MarkdownProps["schemes"]>;
}): ReactNode {
  switch (island.kind) {
    case "code":
      return !island.open && island.language === "mermaid" ? (
        <MermaidDiagram source={island.code} />
      ) : (
        <CodeBlock code={island.code} language={island.language} streaming={island.open} />
      );
    case "link":
      return (
        schemes[island.scheme]?.({ target: island.target, label: island.label }) ?? island.label
      );
    case "image":
      return (
        <span {...props(proseStyles.imageLabel)}>{island.alt === "" ? "image" : island.alt}</span>
      );
    case "table":
      return <MarkdownTable head={island.head} rows={island.rows} />;
  }
}

function tipFor(target: EventTarget): Tip | undefined {
  if (!(target instanceof Element) || target.closest(OPAQUE_ISLAND) !== null) return undefined;
  const anchor = target.closest<HTMLElement>("[data-citation], a[href]");
  const cited = anchor?.dataset["tip"];

  if (anchor === null || anchor === undefined) return undefined;

  if (cited !== undefined) return { anchor, text: cited, side: "top" };
  const href = anchor.getAttribute("href") ?? "";

  return href === "" || href.startsWith("#") ? undefined : { anchor, text: href, side: "bottom" };
}

interface OwnedSlot {
  readonly key: string;
  readonly container: HTMLElement;
  rawKind: string;
  rawA: string;
  rawB: string;
  rawC: boolean;
  mounted: MountedIsland | undefined;
}

function watchIslands(
  publish: (update: (islands: readonly MountedIsland[]) => readonly MountedIsland[]) => void,
) {
  const owned = new WeakMap<HTMLElement, OwnedSlot>();
  let created = 0;

  const adopt = (host: HTMLElement, block: boolean): OwnedSlot => {
    const known = owned.get(host);

    if (known !== undefined) return known;
    created += 1;

    const container = document.createElement(block ? "div" : "span");

    const fresh: OwnedSlot = {
      key: String(created),
      container,
      rawKind: "",
      rawA: "",
      rawB: "",
      rawC: false,
      mounted: undefined,
    };

    owned.set(host, fresh);

    return fresh;
  };

  const place = (host: HTMLElement, container: HTMLElement): void => {
    if (container.parentNode !== host) host.append(container);
  };

  const syncHost = (host: HTMLElement): MountedIsland | undefined => {
    const data = host.dataset;
    const kind = data["nyteIsland"];

    if (kind === undefined) return undefined;
    let rawA = "";
    let rawB = "";
    let rawC = false;

    switch (kind) {
      case "code":
        rawA = data["code"] ?? "";
        rawB = data["language"] ?? "";
        rawC = data["open"] !== undefined;
        break;
      case "link":
        rawA = data["link"] ?? "";
        rawB = data["label"] ?? "";
        break;
      case "image":
        rawA = data["src"] ?? "";
        rawB = data["alt"] ?? "";
        break;
      case "table":
        rawA = data["table"] ?? "";
        break;
      default:
        return undefined;
    }

    const slot = adopt(host, kind === "code" || kind === "table");
    place(host, slot.container);

    if (
      slot.mounted !== undefined &&
      slot.rawKind === kind &&
      slot.rawA === rawA &&
      slot.rawB === rawB &&
      slot.rawC === rawC
    ) {
      return slot.mounted;
    }

    const island = buildIsland(kind, rawA, rawB, rawC);

    if (island === undefined) return undefined;
    slot.rawKind = kind;
    slot.rawA = rawA;
    slot.rawB = rawB;
    slot.rawC = rawC;

    slot.mounted = {
      key: slot.key,
      container: slot.container,
      island,
      signature: `${kind}\u0000${rawB}\u0000${rawC ? "1" : "0"}\u0000${rawA}`,
    };

    return slot.mounted;
  };

  return {
    attach(element: HTMLDivElement): () => void {
      const sync = (): void => {
        const next: MountedIsland[] = [];
        const islandHosts = element.querySelectorAll<HTMLElement>(ISLAND);

        for (let index = 0; index < islandHosts.length; index += 1) {
          const host = islandHosts[index];

          if (host === undefined) continue;
          const mounted = syncHost(host);

          if (mounted !== undefined) next.push(mounted);
        }

        publish((current) =>
          next.length === current.length &&
          next.every(
            (island, index) =>
              island.key === current[index]?.key && island.signature === current[index]?.signature,
          )
            ? current
            : next,
        );
      };

      const observer = new MutationObserver(sync);

      observer.observe(element, {
        subtree: true,
        childList: true,
        attributeFilter: [
          "data-code",
          "data-language",
          "data-open",
          "data-src",
          "data-link",
          "data-table",
        ],
      });
      sync();

      return () => observer.disconnect();
    },
  };
}

function buildIsland(kind: string, rawA: string, rawB: string, rawC: boolean): Island | undefined {
  switch (kind) {
    case "code":
      return {
        kind: "code",
        code: rawA.endsWith("\n") ? rawA.slice(0, -1) : rawA,
        language: rawB,
        open: rawC,
      };
    case "link": {
      const colon = rawA.indexOf(":");

      return {
        kind: "link",
        scheme: rawA.slice(0, colon),
        target: rawA.slice(colon + 1),
        label: rawB,
      };
    }
    case "image":
      return { kind: "image", src: rawA, alt: rawB };
    case "table":
      return readTable(rawA);
    default:
      return undefined;
  }
}

function readTable(html: string): Island {
  const template = document.createElement("template");
  template.innerHTML = html;

  const rows = (selector: string): readonly MarkdownRow[] =>
    [...template.content.querySelectorAll<HTMLTableRowElement>(selector)].map((row) =>
      [...row.cells].map((cell) => ({ html: cell.innerHTML, align: cellAlign(cell) })),
    );

  return { kind: "table", head: rows("thead > tr").at(-1) ?? [], rows: rows("tbody > tr") };
}

function cellAlign(cell: HTMLTableCellElement): MarkdownCell["align"] {
  const align = cell.style.textAlign;

  return align === "center" ? "center" : align === "right" ? "end" : "start";
}

const HTML_ESCAPE = /[&"<>]/gu;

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

function tableIsland(html: string): string {
  const escaped = html.replaceAll(HTML_ESCAPE, escapeHtmlAttr);

  return `<div data-nyte-island="table" data-prose-table class="${tableHostClass}" data-table="${escaped}"></div>`;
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

function codeBlockIsland(html: string): string {
  if (!html.startsWith(CODE_BLOCK)) return html;
  const tag = html.slice(0, html.indexOf(">"));

  const code = html.slice(
    html.indexOf(">", html.indexOf("<code")) + 1,
    html.lastIndexOf("</code>"),
  );

  return `<figure data-nyte-island="code" role="none" class="${slotClass}" data-language="${attribute(tag, "data-language")}"${tag.includes(" data-incomplete=") ? " data-open" : ""} data-code="${code.replaceAll(/<[^>]*>/gu, "")}"></figure>`;
}

function linkHook(html: string, cite: CiteFile, schemes: readonly string[]): string {
  const tag = html.slice(0, html.indexOf(">"));
  const href = attribute(tag, "href");
  const inner = html.slice(tag.length + 1, html.lastIndexOf("</a>"));
  const scheme = schemes.find((name) => href.startsWith(`#${name}:`));

  if (scheme !== undefined) {
    const target = href.slice(scheme.length + 2);

    if (target === "") return inner;

    return `<span data-nyte-island="link" data-link="${scheme}:${target}" data-label="${inner.replaceAll(/<[^>]*>/gu, "").replaceAll('"', "&quot;")}"></span>`;
  }

  const linked = webLink(`${tag}>${inner.replaceAll("<code ", LINKED_CODE)}</a>`);
  const target = decodeHtml(href);

  if (href === "") return linked;

  if (/^[a-z][a-z\d+-]*:/iu.test(target)) return citedLink(linked, cite(target, "link"));

  const open = linked.indexOf(">");

  return citedLink(
    `${linked.slice(0, open)} ${CITE_LINK}${linked.slice(open)}`,
    cite(target, "link"),
  );
}

function citedLink(html: string, file: MarkdownFile | undefined): string {
  if (file === undefined) return html;
  const open = html.indexOf(">");

  return `${html.slice(0, open)}${citationAttributes(file)}>${citationIcon(file)}${html.slice(open + 1)}`;
}

function codeHook(html: string, cite: CiteFile): string {
  const open = html.indexOf(">");
  const text = html.slice(open + 1, html.lastIndexOf("</code>"));

  if (html.startsWith(LINKED_CODE)) return `<code class="${inlineCodeClass}"${html.slice(5)}`;

  return citedCode(text, cite(decodeHtml(text), "code"));
}

function citedCode(text: string, file: MarkdownFile | undefined): string {
  return file !== undefined
    ? `<a href="#" class="${citedCodeClass}" ${CITE_CODE}${citationAttributes(file)}>${citationIcon(file)}<code>${text}</code></a>`
    : `<code class="${inlineCodeClass}" ${CITE_CODE}>${text}</code>`;
}

function citeFiles(root: HTMLElement, cite: CiteFile): void {
  for (const element of root.querySelectorAll<HTMLElement>(`[${CITE_CODE}]`)) {
    const code = element.localName === "code" ? element : element.querySelector("code");
    const text = code?.innerHTML ?? "";
    const file = cite(decodeHtml(code?.textContent ?? ""), "code");

    if ((file !== undefined) !== element.hasAttribute("data-citation")) {
      element.outerHTML = citedCode(text, file);
    }
  }

  for (const link of root.querySelectorAll<HTMLAnchorElement>(`a[${CITE_LINK}]`)) {
    const file = cite(decodeHtml(link.getAttribute("href") ?? ""), "link");

    if ((file !== undefined) === link.hasAttribute("data-citation")) continue;
    link.querySelector(`.${iconClass.split(" ")[0] ?? ""}`)?.remove();
    for (const name of [
      "data-citation",
      "data-tip",
      "data-path",
      "data-line-start",
      "data-line-end",
    ]) {
      link.removeAttribute(name);
    }
    link.outerHTML = citedLink(link.outerHTML, file);
  }
}

function citationAttributes(file: MarkdownFile): string {
  const tip = file.title.replaceAll(HTML_ESCAPE, escapeHtmlAttr);
  const path = file.path.replace(/\/$/u, "").replaceAll(HTML_ESCAPE, escapeHtmlAttr);
  const lines =
    file.lines === undefined
      ? ""
      : ` data-line-start="${String(file.lines.start)}" data-line-end="${String(file.lines.end)}"`;

  return ` data-citation="${file.kind}" data-tip="${tip}" data-path="${path}"${lines}`;
}

function citationIcon(file: MarkdownFile): string {
  const icon = file.kind === "folder" ? folderIconHtml() : fileTypeIconHtml(file.path);

  return `<span class="${iconClass}" aria-hidden="true">${icon}</span>`;
}

const HTML_ENTITY = /&(?:amp|lt|gt|quot|#39);/gu;

const ENTITIES = new Map([
  ["&amp;", "&"],
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&#39;", "'"],
]);

function decodeHtml(text: string): string {
  return text.includes("&")
    ? text.replaceAll(HTML_ENTITY, (entity) => ENTITIES.get(entity) ?? entity)
    : text;
}

function imageIsland(html: string): string {
  return `<span data-nyte-island="image" data-src="${attribute(html, "src")}" data-alt="${attribute(html, "alt")}"></span>`;
}

function clickAction(
  target: EventTarget,
  onOpenFile: MarkdownProps["onOpenFile"],
  onOpenUrl: MarkdownProps["onOpenUrl"],
): (() => void) | undefined {
  if (!(target instanceof Element) || target.closest(OPAQUE_ISLAND) !== null) return undefined;
  const cited = target.closest<HTMLElement>("[data-citation]");

  if (cited !== null) {
    const { path = "", lineStart, lineEnd } = cited.dataset;

    return () =>
      onOpenFile?.(
        lineStart === undefined
          ? { path }
          : { path, lines: { start: Number(lineStart), end: Number(lineEnd) } },
      );
  }

  const href = target.closest("a[href]")?.getAttribute("href");

  if (href === undefined || href === null) return undefined;

  if (href.startsWith("#")) {
    return () =>
      target.ownerDocument.getElementById(href.slice(1))?.scrollIntoView({ block: "center" });
  }

  if (onOpenUrl === undefined) return undefined;

  return () => {
    const url = URL.parse(href);

    if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) return;
    onOpenUrl(url.href);
  };
}
