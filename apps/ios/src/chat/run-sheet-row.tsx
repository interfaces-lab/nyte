import type { ReactNode } from "react";
import { Keyboard, Pressable } from "react-native";
import { router } from "expo-router";
import type { Href } from "expo-router";
import { css, html } from "react-strict-dom";
import type { ChatsEditView, IdChat } from "@nyte-ai/sdk/server";
import {
  formatWholeDuration,
  toolLineText,
  toolLineWords,
  toolStatus,
  toolVerbs,
  withWholeResult,
} from "@nyte-ai/sdk/view";
import type {
  ChildTask,
  GitComparison,
  ToolLineWords,
  ToolPart,
  ToolStatus,
  ToolTone,
  TurnPart,
} from "@nyte-ai/sdk/view";
import { changesHref } from "../changes/changes-scope.ts";
import { DiffStat } from "../changes/diff-stat.tsx";
import { ActivityIcon } from "../ui/activity-icon.tsx";
import { Disclosure } from "../ui/row.tsx";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import type { RunState } from "../ui/run-state.ts";
import { cards, opacities, sizes, space, textStyles, textTones } from "../ui/theme.ts";
import { AgentRow } from "./agent-group.tsx";
import { callAgent, SUBAGENT_TITLE } from "./agent-status.ts";
import { Markdown } from "./markdown.tsx";
import { ToolOutput } from "./tool-output.tsx";
import { useWholeEntry } from "./use-whole-entry.ts";

const LINE = 36;

export interface RunSheetScope {
  readonly chat: IdChat;
  readonly folder: string | undefined;
  readonly comparison: GitComparison | undefined;
  readonly agents: readonly ChildTask[];
  readonly frozen: boolean;
}

export function RunSheetRow({ part, scope }: { part: TurnPart; scope: RunSheetScope }) {
  switch (part.kind) {
    case "tool":
      return <ToolLine call={part} scope={scope} />;
    case "thinking": {
      const streaming = part.live;
      const took = part.endedAt === undefined ? undefined : part.endedAt - part.at;

      return (
        <html.div style={styles.thought}>
          <html.span style={[textStyles.content, textTones.secondaryLabel]}>
            {streaming ? "Thinking" : "Thought"}
            {took === undefined ? null : (
              <html.span style={styles.emphasis}>{` ${formatWholeDuration(took)}`}</html.span>
            )}
          </html.span>
          {part.markdown === "" ? null : (
            <Markdown
              text={part.markdown}
              streaming={streaming && !scope.frozen}
              ink="secondaryLabel"
            />
          )}
        </html.div>
      );
    }
    case "text":
      return part.markdown === "" ? null : (
        <html.div style={styles.thought}>
          <Markdown text={part.markdown} streaming={part.live && !scope.frozen} />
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

function ToolLine({ call, scope }: { call: ToolPart; scope: RunSheetScope }) {
  const status = toolStatus(call);
  const toolClass = call.class;
  const showsOutput =
    toolClass.kind === "shell" ||
    toolClass.kind === "script" ||
    toolClass.kind === "mcp" ||
    toolClass.kind === "custom" ||
    status.tone === "failure";
  const tool = useWholeResult(scope.chat, call, showsOutput);
  const icon = <ToneIcon tone={status.tone} frozen={scope.frozen} />;

  if (toolClass.kind === "delegate" && toolClass.child !== null) {
    const agent = callAgent(call, scope.agents, scope.frozen);

    if (toolClass.role === "task" || toolClass.role === "create") {
      return <AgentRow agent={agent} lane="steps" />;
    }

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
  const edits = tool.edits.map((edit, index) => (
    <EditLine
      key={`${edit.path}:${String(index)}`}
      edit={edit}
      status={toolClass.kind === "edit" ? status : toolStatus({ phase: "ok" })}
      scope={scope}
    />
  ));

  if (toolClass.kind === "edit" && edits.length > 0) return edits;

  return (
    <html.div style={styles.tool}>
      <html.div style={styles.line}>
        {icon}
        <ToolWords words={words} detail={detail} />
      </html.div>
      {showsOutput && tool.output !== "" ? (
        <ToolOutput
          command={toolClass.kind === "shell" ? toolClass.command : undefined}
          text={tool.output}
          tail={tool.phase === "running"}
          surface="card"
        />
      ) : null}
      {edits}
    </html.div>
  );
}

function EditLine({
  edit,
  status,
  scope,
}: {
  edit: ChatsEditView;
  status: ToolStatus;
  scope: RunSheetScope;
}) {
  const words = toolLineWords({ kind: "edit", path: edit.path }, status.tense, scope.folder);

  return (
    <OpeningLine
      href={changesHref({
        chat: scope.chat,
        path: edit.path,
        comparison: scope.comparison,
        edit,
      })}
      label={`${toolLineText(words)}. View changes`}
    >
      <ToneIcon tone={status.tone} frozen={scope.frozen} />
      <ToolWords words={words} detail={status.word} />
      <DiffStat added={edit.added} removed={edit.removed} />
    </OpeningLine>
  );
}

function ToneIcon({ tone, frozen }: { tone: ToolTone; frozen: boolean }) {
  const glyph = toneGlyph(tone, frozen);

  return glyph === undefined ? (
    <ActivityIcon kind="tool" />
  ) : (
    <StatusGlyph status={glyph} size="status" />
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

function useWholeResult(chat: IdChat, call: ToolPart, shown: boolean): ToolPart {
  const whole = useWholeEntry(
    chat,
    shown && call.step?.clipped !== undefined ? call.step.result : undefined,
  );

  return whole === undefined ? call : withWholeResult(call, whole);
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
