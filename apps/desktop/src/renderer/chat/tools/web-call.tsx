import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { toolOutput } from "./tool-words.ts";
import type { ToolMessage } from "./tool-words.ts";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { useTranscriptScope } from "../transcript-context.ts";
import { ToolMark, ToolVerb } from "./tool-card.tsx";
import { toolCardStyles } from "./tool-card.stylex.ts";
import { ToolOutcome } from "./tool-line.tsx";
import { toolFacts } from "./tool-facts.ts";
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

function stringArg(message: ToolMessage, key: string): string | undefined {
  const value = message.state.args?.[key];

  return typeof value === "string" ? value : undefined;
}

const RESULT_HEADING = /^## \[(?<title>.*)\]\((?<url>\S+)\)$/gmu;

/** The hits of a `web_search` result, read from the `## [title](url)` heading each starts with. */
export function searchResults(
  output: string,
): readonly { readonly url: string; readonly title: string | undefined }[] {
  return [...output.matchAll(RESULT_HEADING)].flatMap(({ groups }) =>
    groups?.url === undefined
      ? []
      : [{ url: groups.url, title: groups.title === groups.url ? undefined : groups.title }],
  );
}

export function SearchCallView({ message }: { readonly message: ToolMessage }): ReactElement {
  const { status, running } = toolFacts(message);
  const state = useFullResult(message, true);

  const output = state.phase === "settled" && state.outcome.kind === "ok" ? toolOutput(state) : "";

  const sources = searchResults(output).flatMap((result) => {
    const url = URL.parse(result.url);

    return url === null ? [] : [{ url, title: result.title }];
  });

  return (
    <div {...props(toolCardStyles.stack)}>
      <div {...props(toolCardStyles.line)}>
        <ToolMark icon="search" running={running} />
        <ToolVerb running={running}>{running ? "Searching web" : "Searched web"}</ToolVerb>
        <span {...props(toolCardStyles.muted)}>{stringArg(message, "query")}</span>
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

export function FetchCallView({ message }: { readonly message: ToolMessage }): ReactElement {
  const { status, running } = toolFacts(message);
  const target = stringArg(message, "url");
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
