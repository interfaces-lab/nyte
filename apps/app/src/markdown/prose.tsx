import "@nyte-ai/ui/words/styles.css";
import { asId } from "@nyte-ai/schema";
import type { ByteReader, SessionId, WorkspaceId } from "@nyte-ai/sdk";
import { fileTypeIconHtml, folderIconHtml } from "@nyte-ai/ui/file-type-icon";
import { intent } from "@nyte-ai/ui/surface-theme";
import { Tooltip, TooltipContent, tooltipTiming } from "@nyte-ai/ui/tooltip";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { defaultUrlTransform, Markdown } from "@nyte-ai/ui/words/react";
import type { Components } from "@nyte-ai/ui/words/react";
import { props } from "@stylexjs/stylex";
import { useQuery } from "@tanstack/react-query";
import { createContext, use, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { createPortal } from "react-dom";
import { filesFor, mentionFilesOptions } from "../data/files.ts";
import type { MentionFile } from "../data/files.ts";
import { blobUrlQuery } from "../lib/use-blob-url.ts";
import {
  fileFromUrl,
  inlineCodeReference,
  referenceTitle,
} from "../references/message-references.ts";
import type { MessageReference } from "../references/message-references.ts";
import { useReferenceOpener } from "../references/reference-opener.tsx";
import type { ReferenceOpener } from "../references/reference-opener.tsx";
import { useChatFolder } from "../chats/index.ts";
import { ImageViewer } from "../images/image-viewer.tsx";
import { openConversationLink } from "./external-link.ts";
import { CodeBlock } from "./code-block.tsx";
import { MarkdownTable } from "./markdown-table.tsx";
import type { MarkdownCell, MarkdownRow } from "./markdown-table.tsx";
import { MermaidDiagram } from "./mermaid-diagram.tsx";
import { codeBlockStyles, proseStyles } from "./prose.stylex.ts";

const AGENT_LINK = "agent:";

const NO_FILES: readonly MentionFile[] = [];

export function useCitableFiles(enabled: boolean) {
  return useQuery({
    ...mentionFilesOptions(useChatFolder(), enabled),
    refetchOnMount: false,
    refetchOnWindowFocus: false,
  });
}

export function linkReference(
  href: string,
  files: readonly MentionFile[],
): MessageReference | undefined {
  if (/^[a-z][a-z\d+-]*:/iu.test(href) && !href.startsWith("file:")) return undefined;

  if (href.startsWith("file:")) {
    const file = fileFromUrl(href);

    return file === undefined ? undefined : { kind: "file", file };
  }

  if (href.startsWith("/")) {
    const url = new URL("file:///");
    url.pathname = href.replace(/[#:].*$/u, "");
    const file = fileFromUrl(url.href);

    return file === undefined ? undefined : { kind: "file", file };
  }

  return inlineCodeReference(safeDecode(href), files);
}

function safeDecode(text: string): string {
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
}

function styled(tag: string, style: { readonly className?: string }): (html: string) => string {
  const attribute = ` class="${style.className ?? ""}"`;

  return (html) => `<${tag}${attribute}${html.slice(tag.length + 1)}`;
}

const tableHostClass = props(proseStyles.tableHost).className ?? "";

const slotClass = props(codeBlockStyles.slot).className ?? "";

const inlineCodeClass = props(proseStyles.inlineCode).className ?? "";

const citedCodeClass = [
  ...new Set(
    `${inlineCodeClass} ${props(intent.primary, proseStyles.link).className ?? ""}`
      .split(" ")
      .filter((name) => name !== ""),
  ),
].join(" ");

const iconClass = props(proseStyles.linkIcon).className ?? "";

const CODE_BLOCK = '<div data-markdown="code-block"';

const ISLAND = "[data-nyte-island]";

const OPAQUE_ISLAND = '[data-nyte-island]:not([data-nyte-island="table"])';

const URL_SCHEME = /^[a-z][a-z\d+.-]*:/iu;

const LINKED_CODE = "<code data-nyte-linked ";

const componentsByFiles = new WeakMap<readonly MentionFile[], Components>();

// WARNING: cite paths in the HTML Words writes. Words strips whatever is patched onto a streaming block.
function proseComponents(files: readonly MentionFile[]): Components {
  const known = componentsByFiles.get(files);

  if (known !== undefined) return known;

  const built = {
    p: styled("p", props(proseStyles.paragraph)),
    h1: styled("h1", props(proseStyles.heading, proseStyles.h1)),
    h2: styled("h2", props(proseStyles.heading, proseStyles.h2)),
    h3: styled("h3", props(proseStyles.heading, proseStyles.h3)),
    h4: styled("h4", props(proseStyles.heading, proseStyles.h4)),
    h5: styled("h5", props(proseStyles.heading, proseStyles.h5)),
    h6: styled("h6", props(proseStyles.heading, proseStyles.h6)),
    strong: styled("strong", props(proseStyles.strong)),
    // WARNING: keep `a` before `inlineCode`, so code inside a link is marked and stays uncited.
    a: (html: string) => linkHook(html, files),
    inlineCode: (html: string) => codeHook(html, files),
    ul: styled("ul", props(proseStyles.list)),
    ol: styled("ol", props(proseStyles.list)),
    li: styled("li", props(proseStyles.listItem)),
    input: styled("input", props(proseStyles.taskCheckbox)),
    blockquote: styled("blockquote", props(proseStyles.blockquote)),
    hr: styled("hr", props(proseStyles.rule)),
    div: codeBlockIsland,
    img: imageIsland,
    // WARNING: keep `table` last. Words applies components in order, so its cells arrive styled.
    table: tableIsland,
  } satisfies Components;

  componentsByFiles.set(files, built);

  return built;
}

const generations = new WeakMap<readonly MentionFile[], number>();

let lastGeneration = 0;

function filesGeneration(files: readonly MentionFile[]): number {
  const known = generations.get(files);

  if (known !== undefined) return known;
  lastGeneration += 1;
  generations.set(files, lastGeneration);

  return lastGeneration;
}

const webLink = styled("a", props(intent.primary, proseStyles.link, proseStyles.webLink));

const urlTransform = (url: string): string | null | undefined =>
  url.startsWith(AGENT_LINK)
    ? `#${url}`
    : defaultUrlTransform(url.startsWith("file:") ? filePath(url) : url);

function filePath(url: string): string {
  const parsed = URL.parse(url);

  return parsed === null ? "" : `${parsed.pathname}${parsed.hash}`;
}

/** Draws an `agent:` link in Markdown from the cited session and the link's text. */
export type AgentCitation = (citation: {
  readonly session: SessionId;
  readonly label: string;
}) => ReactNode;

/** The renderer for `agent:` links. Without a provider a citation shows its plain text. */
export const AgentCitationContext = createContext<AgentCitation>(({ label }) => label);

export function Prose({
  markdown,
  streaming = false,
}: {
  markdown: string;
  streaming?: boolean;
}): ReactElement {
  const opener = useReferenceOpener();
  const files = useCitableFiles(opener !== undefined).data ?? NO_FILES;
  const [islands, setIslands] = useState<readonly MountedIsland[]>([]);
  const [watcher] = useState(() => watchIslands(setIslands));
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
    // oxlint-disable-next-line nyte-interactions/no-clickable-non-control -- delegates clicks from the native links and file paths that Words renders inside
    <div
      ref={(element) => (element === null ? undefined : watcher.attach(element))}
      {...props(proseStyles.root)}
      onClick={(event) => {
        const action = clickAction(event.target, opener, files);

        if (action === undefined) return;
        event.preventDefault();
        action();
      }}
      onPointerOver={(event) => enter(event.target)}
      onPointerOut={(event) => leave(event.target, event.relatedTarget)}
      onFocus={(event) => enter(event.target)}
      onBlur={(event) => leave(event.target, event.relatedTarget)}
    >
      <Markdown
        key={filesGeneration(files)}
        isAnimating={streaming}
        animated
        components={proseComponents(files)}
        controls={false}
        lineNumbers={false}
        urlTransform={urlTransform}
      >
        {markdown}
      </Markdown>
      {islands.map((mounted) =>
        createPortal(<IslandContent island={mounted.island} />, mounted.container, mounted.key),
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

type FileReference = Extract<MessageReference, { kind: "file" }>;

type Island =
  | {
      readonly kind: "code";
      readonly code: string;
      readonly language: string;
      readonly open: boolean;
    }
  | { readonly kind: "agent"; readonly session: string; readonly label: string }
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

function IslandContent({ island }: { readonly island: Island }): ReactNode {
  const citation = use(AgentCitationContext);

  switch (island.kind) {
    case "code":
      return !island.open && island.language === "mermaid" ? (
        <MermaidDiagram source={island.code} />
      ) : (
        <CodeBlock code={island.code} lang={island.language} streaming={island.open} />
      );
    case "agent":
      return citation({ session: asId<"session">(island.session), label: island.label });
    case "image":
      return <MarkdownImage src={island.src} alt={island.alt} />;
    case "table":
      return <MarkdownTable head={island.head} rows={island.rows} />;
  }
}

function MarkdownImage({ src, alt }: { readonly src: string; readonly alt: string }): ReactNode {
  const folder = useChatFolder();
  const label = alt === "" ? "image" : alt;

  return (
    <span {...props(proseStyles.imageLabel)}>
      {folder === undefined || src === "" || URL_SCHEME.test(src) ? (
        label
      ) : (
        <FileImage workspace={folder.id} path={safeDecode(src)} label={label} />
      )}
    </span>
  );
}

function FileImage(input: {
  readonly workspace: WorkspaceId;
  readonly path: string;
  readonly label: string;
}): ReactNode {
  const url = useQuery({
    ...blobUrlQuery(["files", "bytes", input.workspace, input.path], () =>
      readImage(input.workspace, input.path),
    ),
    staleTime: 10_000,
    refetchOnMount: true,
  }).data;

  return url === undefined ? (
    input.label
  ) : (
    <span {...props(proseStyles.imageSpacing)}>
      <ImageViewer src={url} name={input.path.split("/").at(-1) ?? input.label}>
        <img src={url} alt={input.label} {...props(proseStyles.image)} />
      </ImageViewer>
    </span>
  );
}

async function readImage(workspace: WorkspaceId, path: string): Promise<ByteReader> {
  const reader = await (await filesFor(workspace)).bytes(path);

  if (reader.mime?.startsWith("image/") === true) return reader;
  await reader.close();

  throw new Error(`${path} is not an image.`);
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
      case "agent":
        rawA = data["session"] ?? "";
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
          "data-session",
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
    case "agent":
      return { kind: "agent", session: rawA, label: rawB };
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

function linkHook(html: string, files: readonly MentionFile[]): string {
  const tag = html.slice(0, html.indexOf(">"));
  const href = attribute(tag, "href");
  const inner = html.slice(tag.length + 1, html.lastIndexOf("</a>"));

  if (href.startsWith(`#${AGENT_LINK}`)) {
    const session = href.slice(AGENT_LINK.length + 1);

    if (session === "") return inner;

    return `<span data-nyte-island="agent" data-session="${session}" data-label="${inner.replaceAll(/<[^>]*>/gu, "").replaceAll('"', "&quot;")}"></span>`;
  }

  const linked = webLink(`${tag}>${inner.replaceAll("<code ", LINKED_CODE)}</a>`);
  const reference = href === "" ? undefined : linkReference(decodeHtml(href), files);

  if (reference?.kind !== "file") return linked;
  const open = linked.indexOf(">");

  return `${linked.slice(0, open)}${citationAttributes(reference)}>${citationIcon(reference)}${linked.slice(open + 1)}`;
}

function codeHook(html: string, files: readonly MentionFile[]): string {
  const open = html.indexOf(">");
  const rest = html.slice(open);
  const reference = html.startsWith(LINKED_CODE)
    ? undefined
    : inlineCodeReference(decodeHtml(html.slice(open + 1, html.lastIndexOf("</code>"))), files);

  if (reference?.kind !== "file") return `<code class="${inlineCodeClass}"${html.slice(5)}`;

  return `<code class="${citedCodeClass}"${html.slice(5, open)}${citationAttributes(reference)}>${citationIcon(reference)}${rest.slice(1)}`;
}

function citationAttributes(reference: FileReference): string {
  const tip = (referenceTitle(reference) ?? "").replaceAll(HTML_ESCAPE, escapeHtmlAttr);

  return ` data-citation="${reference.file.kind}" data-tip="${tip}"`;
}

function citationIcon(reference: FileReference): string {
  const icon =
    reference.file.kind === "folder" ? folderIconHtml() : fileTypeIconHtml(reference.file.path);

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
  opener: ReferenceOpener | undefined,
  files: readonly MentionFile[],
): (() => void) | undefined {
  if (!(target instanceof Element) || target.closest(OPAQUE_ISLAND) !== null) return undefined;
  const href = target.closest("a[href]")?.getAttribute("href");

  if (href === undefined || href === null) {
    const code = target.closest("code");

    if (code === null || code.closest("pre") !== null || opener === undefined) return undefined;
    const reference = inlineCodeReference(code.textContent ?? "", files);

    return reference === undefined ? undefined : opener(reference);
  }

  if (href.startsWith("#")) {
    return () =>
      target.ownerDocument.getElementById(href.slice(1))?.scrollIntoView({ block: "center" });
  }

  const reference = opener === undefined ? undefined : linkReference(href, files);

  return (
    (reference === undefined ? undefined : opener?.(reference)) ??
    (() => openConversationLink(href, opener))
  );
}
