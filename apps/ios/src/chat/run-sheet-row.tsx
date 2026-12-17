import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Keyboard, Pressable } from "react-native";
import { router } from "expo-router";
import type { Href } from "expo-router";
import { css, html } from "react-strict-dom";
import type { IdChat } from "@nyte-ai/sdk/server";
import {
  formatWholeDuration,
  toolLineText,
  toolLineWords,
  toolOutput,
  toolStatus,
  toolVerbs,
  withWholeResult,
} from "@nyte-ai/sdk/view";
import type {
  ChildTask,
  GitComparison,
  Message,
  ToolLineWords,
  ToolMessage,
  ToolPartState,
  ToolTone,
} from "@nyte-ai/sdk/view";
import { changesHref } from "../changes/changes-scope.ts";
import { DiffStat } from "../changes/diff-stat.tsx";
import { useConnection, useHost } from "../computers/host-context.tsx";
import { ActivityIcon } from "../ui/activity-icon.tsx";
import { Disclosure } from "../ui/row.tsx";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import type { RunState } from "../ui/run-state.ts";
import { cards, opacities, sizes, space, textStyles, textTones } from "../ui/theme.ts";
import { AgentRow } from "./agent-group.tsx";
import { callAgent, SUBAGENT_TITLE } from "./agent-status.ts";
import { Markdown } from "./markdown.tsx";
import { ToolOutput } from "./tool-output.tsx";

const LINE = 36;

/** What every row of one run sheet shares: its chat, folder, run snapshots, subagents and whether it is live. */
export interface RunSheetScope {
  readonly chat: IdChat;
  readonly folder: string | undefined;
  /** The run's snapshots, once it ended with both. */
  readonly comparison: GitComparison | undefined;
  readonly agents: readonly ChildTask[];
  /** The server isn't live, so running steps are only as last seen. */
  readonly frozen: boolean;
}

/**
 * One step in the run sheet: a thought in muted text, what the agent wrote between its tools, a
 * compaction, or a tool line with its output folded.
 */
export function RunSheetRow({ message, scope }: { message: Message; scope: RunSheetScope }) {
  switch (message.partKind) {
    case "tool":
      return <ToolLine message={message} scope={scope} />;
    case "thinking": {
      const streaming = message.status.kind === "live";
      const took =
        message.status.kind === "settled" && message.status.endedAt !== undefined
          ? message.status.endedAt - message.at
          : undefined;

      return (
        <html.div style={styles.thought}>
          <html.span style={[textStyles.content, textTones.secondaryLabel]}>
            {streaming ? "Thinking" : "Thought"}
            {took === undefined ? null : (
              <html.span style={styles.emphasis}>{` ${formatWholeDuration(took)}`}</html.span>
            )}
          </html.span>
          {message.state.markdown === "" ? null : (
            <Markdown
              text={message.state.markdown}
              streaming={streaming && !scope.frozen}
              ink="secondaryLabel"
            />
          )}
        </html.div>
      );
    }
    case "text":
      return message.state.markdown === "" ? null : (
        <html.div style={styles.thought}>
          <Markdown
            text={message.state.markdown}
            streaming={message.status.kind === "live" && !scope.frozen}
          />
        </html.div>
      );
    case "compaction":
      return (
        <html.div style={styles.line}>
          <html.span style={[textStyles.content, textTones.secondaryLabel]}>
            Compacted the conversation
          </html.span>
        </html.div>
      );
    case "canvas":
      return null;
  }
}

function ToolLine({ message, scope }: { message: ToolMessage; scope: RunSheetScope }) {
  const status = toolStatus(message);
  const toolClass = message.state.class;
  const showsOutput =
    toolClass.kind === "shell" || toolClass.kind === "custom" || status.tone === "failure";
  const tool = useWholeResult(scope.chat, message, showsOutput);
  const glyph = toneGlyph(status.tone, scope.frozen);
  const icon =
    glyph === undefined ? (
      <ActivityIcon kind="tool" />
    ) : (
      <StatusGlyph status={glyph} size="status" />
    );

  if (toolClass.kind === "delegate" && toolClass.child !== null) {
    const agent = callAgent(message, scope.agents, scope.frozen);

    if (toolClass.role === "task" || toolClass.role === "create") return <AgentRow agent={agent} />;
    const name = agent.title === SUBAGENT_TITLE ? (toolClass.title ?? SUBAGENT_TITLE) : agent.title;
    const verb = toolVerbs(toolClass)[status.tense === "running" ? "running" : "past"];

    return (
      <OpeningLine href={`/chat/${toolClass.child}`} label={`${verb} ${name}`}>
        {icon}
        <html.span style={[textStyles.body, textTones.secondaryLabel, styles.words]}>
          {`${verb} `}
          <html.span style={textTones.label}>{name}</html.span>
        </html.span>
      </OpeningLine>
    );
  }

  const words = toolLineWords(toolClass, status.tense, scope.folder);
  const detail = status.word ?? (toolClass.kind === "shell" ? toolClass.description : undefined);
  const line = <ToolWords words={words} detail={detail} />;

  if (tool.phase === "settled" && tool.changes !== null && toolClass.kind === "edit") {
    const [edit] = tool.edits;

    return (
      <OpeningLine
        href={changesHref({
          chat: scope.chat,
          path: edit?.path ?? toolClass.path,
          comparison: scope.comparison,
          edit,
        })}
        label={`${toolLineText(words)}. View changes`}
      >
        {icon}
        {line}
        <DiffStat added={tool.changes.added} removed={tool.changes.removed} />
      </OpeningLine>
    );
  }

  const progress = tool.phase === "running" ? tool.progress?.text : undefined;
  const output = progress === undefined || progress === "" ? toolOutput(tool) : progress;

  return (
    <html.div style={styles.tool}>
      <html.div style={styles.line}>
        {icon}
        {line}
      </html.div>
      {showsOutput && output !== "" ? (
        <ToolOutput
          command={toolClass.kind === "shell" ? toolClass.command : undefined}
          text={output}
          tail={progress !== undefined}
        />
      ) : null}
    </html.div>
  );
}

function ToolWords({ words, detail }: { words: ToolLineWords; detail: string | undefined }) {
  return (
    <html.span style={[textStyles.body, textTones.secondaryLabel, styles.words]}>
      {words.verb === undefined ? null : `${words.verb}${words.subject === undefined ? "" : " "}`}
      {words.subject === undefined ? null : (
        <html.span style={[words.code && textStyles.mono, textTones.label]}>
          {words.subject}
        </html.span>
      )}
      {words.place === undefined ? null : ` in ${words.place}`}
      {words.noun === undefined ? null : ` ${words.noun}`}
      {detail === undefined ? null : (
        <html.span style={textStyles.content}>{` · ${detail}`}</html.span>
      )}
    </html.span>
  );
}

function useWholeResult(chat: IdChat, message: ToolMessage, shown: boolean): ToolPartState {
  const connection = useConnection();
  const host = useHost().host.id;
  const result = message.result;
  const reads = shown && message.elided === true && result !== undefined;
  const query = useQuery({
    queryKey: ["entries.read", host, chat, result],
    queryFn: async () =>
      (await connection.call("entries.read", { chat, entry: result ?? "" })).entry,
    enabled: reads,
    staleTime: Number.POSITIVE_INFINITY,
  });

  return reads && query.data !== undefined
    ? withWholeResult(message.state, query.data)
    : message.state;
}

function OpeningLine({
  href,
  label,
  children,
}: {
  href: Href;
  label: string;
  children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={() => {
        Keyboard.dismiss();
        router.push(href);
      }}
    >
      {({ pressed }) => (
        <html.div style={[styles.line, styles.opening, pressed && styles.pressed]}>
          {children}
          <Disclosure />
        </html.div>
      )}
    </Pressable>
  );
}

function toneGlyph(tone: ToolTone, frozen: boolean): RunState | undefined {
  switch (tone) {
    case "running":
      return frozen ? "stale" : "working";
    case "attention":
      return "needsYou";
    case "failure":
      return "failed";
    case "success":
    case "stopped":
      return undefined;
  }
}

const styles = css.create({
  thought: {
    display: "flex",
    flexDirection: "column",
    gap: cards.headerGap,
    paddingBlock: space.control,
  },
  emphasis: { fontWeight: 500 },
  tool: {
    display: "flex",
    flexDirection: "column",
    gap: space.glyphLabel,
  },
  line: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    minHeight: LINE,
  },
  opening: { minHeight: sizes.target },
  pressed: { opacity: opacities.pressed },
  words: { flexGrow: 1, flexShrink: 1, minWidth: 0, textAlign: "start" },
});
