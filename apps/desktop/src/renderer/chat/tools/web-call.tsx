import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { toolFacts } from "@nyte-ai/sdk/view";
import type { ToolPart } from "@nyte-ai/sdk/view";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { useTranscriptScope } from "../transcript-context.ts";
import { ToolMark, ToolVerb } from "./tool-card.tsx";
import { toolCardStyles } from "./tool-card.stylex.ts";
import { ToolOutcome } from "./tool-line.tsx";
import { useFullResult } from "./use-full-result.ts";

const SHOWN_SOURCES = 4;

const styles = create({
  sources: { display: "flex", flexWrap: "wrap", gap: space.s1, paddingBlockEnd: space.s1 },
  chip: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1,
    maxWidth: "100%",
    minWidth: 0,
    paddingBlock: space.s0_5,
    paddingInlineStart: space.s1_5,
    paddingInlineEnd: space.s2,
    borderRadius: radius.pill,
    color: { default: role.contentSecondary, ":hover": { [media.hover]: role.contentPrimary } },
    backgroundColor: {
      default: role.fillTertiary,
      ":hover": { [media.hover]: role.fillSecondary },
    },
    textDecoration: "none",
    whiteSpace: "nowrap",
  },
  chipText: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" },
  chipMuted: { color: role.contentTertiary },
  more: { alignSelf: "center", color: role.contentTertiary },
});

function site(url: URL): string {
  return url.hostname.replace(/^www\./u, "");
}

function stringArg(call: ToolPart, key: string): string | undefined {
  const value = call.args?.[key];

  return typeof value === "string" ? value : undefined;
}

const RESULT_HEADING = /^## \[(?<title>.*)\]\((?<url>\S+)\)$/gmu;

const RESULT_LINKS = /^Links: (?<links>\[.*\])$/gmu;

interface SearchResult {
  readonly url: string;
  readonly title: string | undefined;
}

function linkedResults(links: string): readonly SearchResult[] {
  let items: unknown;

  try {
    items = JSON.parse(links);
  } catch {
    return [];
  }
  if (!Array.isArray(items)) return [];

  return items.flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null || !("url" in item)) return [];
    const { url } = item;
    const title = "title" in item && typeof item.title === "string" ? item.title : undefined;

    return typeof url === "string" ? [{ url, title: title === url ? undefined : title }] : [];
  });
}

/**
 * The hits of a web search's result, each URL once. Nyte's `web_search` starts each hit with a
 * `## [title](url)` heading. Claude Code's `WebSearch` lists them as JSON `{title, url}` objects
 * on a `Links: [...]` line, one line per search it ran. A hit's title is undefined when it only
 * repeats the URL.
 */
export function searchResults(output: string): readonly SearchResult[] {
  const headed = [...output.matchAll(RESULT_HEADING)].flatMap(({ groups }) =>
    groups?.url === undefined
      ? []
      : [{ url: groups.url, title: groups.title === groups.url ? undefined : groups.title }],
  );
  const linked = [...output.matchAll(RESULT_LINKS)].flatMap(({ groups }) =>
    groups?.links === undefined ? [] : linkedResults(groups.links),
  );

  return [...new Map([...headed, ...linked].map((result) => [result.url, result])).values()];
}

/** A web search as one line with its query, and under it a chip for each site it found. */
export function SearchCallView({ call }: { readonly call: ToolPart }): ReactElement {
  const { status, running } = toolFacts(call);
  const shown = useFullResult(call, true);

  const output = shown.phase === "ok" ? shown.output : "";

  const sources = searchResults(output).flatMap((result) => {
    const url = URL.parse(result.url);

    return url === null ? [] : [{ url, title: result.title }];
  });

  return (
    <div {...props(toolCardStyles.stack)}>
      <div {...props(toolCardStyles.line)}>
        <ToolMark icon="search" running={running} />
        <ToolVerb running={running}>{running ? "Searching web" : "Searched web"}</ToolVerb>
        <span {...props(toolCardStyles.muted)}>{stringArg(call, "query")}</span>
        <ToolOutcome status={status} />
      </div>
      {sources.length > 0 && (
        <div {...props(styles.sources, toolCardStyles.hang)}>
          {sources.slice(0, SHOWN_SOURCES).map((source) => (
            <SiteChip key={source.url.href} url={source.url} title={source.title} />
          ))}
          {sources.length > SHOWN_SOURCES && (
            <span {...props(text.sm, styles.more)}>+{sources.length - SHOWN_SOURCES} more</span>
          )}
        </div>
      )}
    </div>
  );
}

/** A web page the agent read, as one line with a chip that opens the page. */
export function FetchCallView({ call }: { readonly call: ToolPart }): ReactElement {
  const { status, running } = toolFacts(call);
  const target = stringArg(call, "url");
  const url = target === undefined ? null : URL.parse(target);

  return (
    <div {...props(toolCardStyles.line)}>
      <ToolMark icon="globe" running={running} />
      <ToolVerb running={running}>{running ? "Reading" : "Read"}</ToolVerb>
      {url !== null && <SiteChip url={url} path />}
      <ToolOutcome status={status} />
    </div>
  );
}

function SiteChip({
  url,
  title,
  path = false,
}: {
  readonly url: URL;
  readonly title?: string;
  readonly path?: boolean;
}): ReactElement {
  const opener = useTranscriptScope()?.openUrl;
  const open = opener === undefined ? undefined : () => opener(url.href);

  return (
    <a
      href={url.href}
      title={title ?? url.href}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => {
        if (open === undefined) return;
        event.preventDefault();
        open();
      }}
      {...props(text.sm, styles.chip, focus.ring)}
    >
      <ToolMark brand={site(url)} icon="globe" small />
      <span {...props(styles.chipText)}>{site(url)}</span>
      {path && (
        <span {...props(styles.chipText, styles.chipMuted)}>
          {url.pathname === "/" ? "" : url.pathname}
        </span>
      )}
    </a>
  );
}
