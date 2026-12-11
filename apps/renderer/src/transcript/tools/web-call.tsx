import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { getShellBridge } from "../../lib/shell-bridge.ts";
import { entrySpokenText, jsonObject, strField } from "../presentation.ts";
import type { StepToolData } from "../step-entries.ts";
import { useTranscriptScope } from "../transcript-context.tsx";
import { ToolMark, ToolVerb, toolCardStyles } from "./tool-card.tsx";
import { ToolOutcome } from "./tool-line.tsx";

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

interface SearchSource {
  readonly url: URL;
  readonly title?: string;
}

function parseSearchSources(raw: string): readonly SearchSource[] {
  if (raw.trim() === "") return [];

  try {
    const parsed: unknown = JSON.parse(raw);
    const list = Array.isArray(parsed)
      ? parsed
      : jsonObject(parsed) && Array.isArray(parsed["results"])
        ? parsed["results"]
        : [];

    return list.flatMap((item): readonly SearchSource[] => {
      if (!jsonObject(item) || typeof item["url"] !== "string") return [];
      const url = URL.parse(item["url"]);

      if (url === null) return [];

      return [
        {
          url,
          ...(typeof item["title"] === "string" ? { title: item["title"] } : {}),
        },
      ];
    });
  } catch {
    return [];
  }
}

export function SearchCallView({ tool }: { readonly tool: StepToolData }): ReactElement {
  const { status } = tool;
  const running = status.tense === "running";
  const query = strField(tool.input, "query") ?? tool.step.label;
  const raw = entrySpokenText(tool.resultEntry) || tool.step.text || "";
  const sources = status.tone === "success" ? parseSearchSources(raw) : [];

  return (
    <div {...props(toolCardStyles.stack)}>
      <div {...props(toolCardStyles.line)}>
        <ToolMark icon="search" running={running} />
        <ToolVerb running={running}>{running ? "Searching web" : "Searched web"}</ToolVerb>
        {query !== undefined && <span {...props(toolCardStyles.muted)}>{query}</span>}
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

export function FetchCallView({ tool }: { readonly tool: StepToolData }): ReactElement {
  const { status } = tool;
  const running = status.tense === "running";
  const rawUrl = strField(tool.input, "url") ?? tool.step.label ?? "";
  const url = URL.parse(rawUrl);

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
  const scope = useTranscriptScope();

  return (
    <a
      href={url.href}
      title={title ?? url.href}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => {
        event.preventDefault();

        if (scope?.onOpenUrl !== undefined) {
          scope.onOpenUrl(url.href);
        } else {
          void getShellBridge()
            .openExternal(url.href)
            .catch(() => undefined);
        }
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
