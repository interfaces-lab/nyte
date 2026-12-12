import type { ReactNode } from "react";
import { Keyboard, Pressable } from "react-native";
import { router } from "expo-router";
import type { Href } from "expo-router";
import { css, html } from "react-strict-dom";
import {
  condensedCommand,
  formatWholeDuration,
  SUBAGENT_TITLE,
  toolNoun,
  toolStatus,
  toolSubject,
  toolTitle,
  toolVerbs,
} from "@nyte-ai/plugin/client/presentation";
import type { ToolTense, ToolTone } from "@nyte-ai/plugin/client/presentation";
import type { SessionId, SessionInfo, ToolClass, ToolOutcome } from "@nyte-ai/sdk";
import { DiffStat } from "../changes/diff-stat.tsx";
import { ActivityIcon } from "../ui/activity-icon.tsx";
import { Disclosure } from "../ui/row.tsx";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import type { RunState } from "../ui/run-state.ts";
import { cards, opacities, sizes, space, textStyles, textTones } from "../ui/theme.ts";
import { AgentRow } from "./agent-group.tsx";
import { agentState } from "./agent-status.ts";
import { Markdown } from "./markdown.tsx";
import { ToolOutput } from "./tool-output.tsx";
import type { Step, ToolStep } from "./transcript.ts";
import { useWholeToolState } from "./use-whole-tool-state.ts";

const LINE = 36;

/** One step in the run sheet: a thought in muted text, or a tool line with its output folded. */
export function RunSheetRow({
  step,
  session,
  subagents,
  frozen,
}: {
  step: Step;
  session: SessionId;
  subagents: readonly SessionInfo[];
  frozen: boolean;
}) {
  if (step.kind === "tool") {
    return <ToolLine step={step} session={session} subagents={subagents} frozen={frozen} />;
  }

  return (
    <html.div style={styles.thought}>
      <html.span style={[textStyles.content, textTones.secondaryLabel]}>
        {step.streaming ? "Thinking" : "Thought"}
        {step.took === undefined ? null : (
          <html.span style={styles.emphasis}>{` ${formatWholeDuration(step.took)}`}</html.span>
        )}
      </html.span>
      {step.text === "" ? null : (
        <Markdown text={step.text} streaming={step.streaming && !frozen} ink="secondaryLabel" />
      )}
    </html.div>
  );
}

function ToolLine({
  step,
  session,
  subagents,
  frozen,
}: {
  step: ToolStep;
  session: SessionId;
  subagents: readonly SessionInfo[];
  frozen: boolean;
}) {
  const tool = useWholeToolState(session, step) ?? step.state;
  const status = toolStatus(step);
  const toolClass = tool.class;
  const glyph = toneGlyph(status.tone, frozen);
  const icon =
    glyph === undefined ? (
      <ActivityIcon kind="tool" />
    ) : (
      <StatusGlyph status={glyph} size="status" />
    );

  const child =
    toolClass.kind === "delegate"
      ? subagents.find((candidate) =>
          toolClass.child === null
            ? candidate.call === tool.call
            : candidate.id === toolClass.child,
        )
      : undefined;

  if (toolClass.kind === "delegate" && child !== undefined) {
    if (toolClass.role === "task" || toolClass.role === "create") {
      const entry = { id: step.id, child: child.id, title: toolClass.title, task: undefined, step };

      return <AgentRow agent={{ entry, child, state: agentState(child, entry, frozen) }} />;
    }

    const name = child.name ?? toolClass.title ?? SUBAGENT_TITLE;
    const verb = toolVerbs(toolClass)[status.tense === "running" ? "running" : "past"];

    return (
      <OpeningLine href={`/chat/${child.id}`} label={`${verb} ${name}`}>
        {icon}
        <html.span style={[textStyles.body, textTones.secondaryLabel, styles.words]}>
          {`${verb} `}
          <html.span style={textTones.label}>{name}</html.span>
        </html.span>
      </OpeningLine>
    );
  }

  const changes =
    tool.phase === "settled" && tool.changes !== null && toolClass.kind === "edit"
      ? { path: toolClass.path, added: tool.changes.added, removed: tool.changes.removed }
      : undefined;

  const progress = tool.phase === "running" ? tool.progress?.text : undefined;
  const settled = tool.phase === "settled" ? readOutput(tool.outcome) : undefined;
  const output = progress === undefined || progress === "" ? settled : progress;
  const showsOutput =
    toolClass.kind === "shell" || toolClass.kind === "custom" || status.tone === "failure";
  const detail = status.word ?? (toolClass.kind === "shell" ? toolClass.description : undefined);
  const words = <ToolWords toolClass={toolClass} tense={status.tense} detail={detail} />;

  if (changes !== undefined) {
    return (
      <OpeningLine
        href={{ pathname: "/changes/[id]", params: { id: session, path: changes.path } }}
        label={`${toolTitle(toolClass, status.tense)}. View changes`}
      >
        {icon}
        {words}
        <DiffStat added={changes.added} removed={changes.removed} />
      </OpeningLine>
    );
  }

  return (
    <html.div style={styles.tool}>
      <html.div style={styles.line}>
        {icon}
        {words}
      </html.div>
      {showsOutput && output !== undefined && output !== "" ? (
        <ToolOutput
          command={toolClass.kind === "shell" ? toolClass.command : undefined}
          text={output}
          tail={progress !== undefined}
        />
      ) : null}
    </html.div>
  );
}

function ToolWords({
  toolClass,
  tense,
  detail,
}: {
  toolClass: ToolClass;
  tense: ToolTense;
  detail: string | undefined;
}) {
  const named = toolClass.kind === "custom" || toolClass.kind === "delegate";
  const verb = named || tense === "none" ? undefined : toolVerbs(toolClass)[tense];
  const noun = named || tense !== "none" ? undefined : toolNoun(toolClass);
  const subject = named ? undefined : toolSubject(toolClass);

  return (
    <html.span style={[textStyles.body, textTones.secondaryLabel, styles.words]}>
      {named ? toolTitle(toolClass, tense) : null}
      {verb === undefined ? null : `${verb} `}
      {subject === undefined ? null : (
        <html.span style={[textStyles.mono, textTones.label]}>
          {toolClass.kind === "shell" ? condensedCommand(subject, undefined) : subject}
        </html.span>
      )}
      {noun === undefined ? null : ` ${noun}`}
      {detail === undefined ? null : (
        <html.span style={textStyles.content}>{` · ${detail}`}</html.span>
      )}
    </html.span>
  );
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
    default: {
      const exhaustive: never = tone;

      return exhaustive;
    }
  }
}

function readOutput(outcome: ToolOutcome): string | undefined {
  switch (outcome.kind) {
    case "ok":
      return outcome.content
        .flatMap((item) => (item.kind === "text" ? [item.text] : []))
        .join("\n");
    case "failed":
      return outcome.message;
    case "rejected":
      return outcome.reason;
    case "interrupted":
    case "stopped":
      return undefined;
    default: {
      const exhaustive: never = outcome;

      return exhaustive;
    }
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
