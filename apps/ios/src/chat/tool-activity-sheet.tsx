import { useState } from "react";
import { Text } from "react-native";
import { router } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { LegendList } from "@legendapp/list/react-native";
import { css, html } from "react-strict-dom";
import type { HeadName, SessionId, ToolClass, ToolOutcome } from "@nyte-ai/sdk";
import {
  condensedCommand,
  toolNoun,
  toolStatus,
  toolSubject,
  toolTitle,
  toolVerbs,
} from "@nyte-ai/plugin/client/presentation";
import type { ToolTense, ToolTone } from "@nyte-ai/plugin/client/presentation";
import { useHost } from "../computers/host-context.tsx";
import { useChat, useSessions } from "../computers/live.ts";
import { DiffStat } from "../changes/diff-stat.tsx";
import { Button } from "../ui/button.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import type { RunState } from "../ui/status-glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { Disclosure, Row, rowHeights } from "../ui/row.tsx";
import { Unavailable } from "../ui/unavailable.tsx";
import { SheetHeader } from "../ui/sheet.tsx";
import {
  tokens,
  useTheme,
  space,
  iconSizes,
  radii,
  cards,
  typeScale,
  textStyles,
  textTones,
} from "../ui/theme.ts";
import { delegateName, indexDelegateNames } from "./delegate-names.ts";
import { Markdown } from "./markdown.tsx";
import { conversationRows } from "./transcript-rows.ts";
import type { ActivityPart } from "./transcript-rows.ts";
import { useWholeToolState } from "./use-whole-tool-state.ts";

const OUTPUT_LINES = 40;

const BLOCK_CHARACTERS = 4000;

const OVERLONG_BLOCK = new RegExp(String.raw`[\s\S]{1,${String(BLOCK_CHARACTERS)}}`, "gu");

function activityTitle(
  toolClass: ToolClass,
  tense: ToolTense,
  names: ReadonlyMap<SessionId, string>,
): string {
  if (toolClass.kind === "shell" && toolClass.description !== undefined) {
    return toolClass.description;
  }

  return toolClass.kind === "delegate"
    ? toolTitle(toolClass, tense, delegateName(toolClass, names))
    : toolTitle(toolClass, tense);
}

function activityState(part: ActivityPart, names: ReadonlyMap<SessionId, string>) {
  if (part.kind === "thinking") {
    return {
      title: part.streaming ? "Thinking" : "Thoughts",
      tone: part.streaming ? ("running" as const) : ("success" as const),
    };
  }

  const status = toolStatus(part);
  const title = activityTitle(part.state.class, status.tense, names);

  return {
    title: status.word === undefined ? title : `${title} · ${status.word}`,
    tone: status.tone,
  };
}

export function activitySummary(
  parts: readonly ActivityPart[],
  names: ReadonlyMap<SessionId, string>,
) {
  const states = parts.map((part) => activityState(part, names));
  const attention = states.find((state) => state.tone === "attention");
  const active = states.findLast((state) => state.tone === "running");
  const failed = states.filter((state) => state.tone === "failure").length;

  if (attention !== undefined) {
    return failed === 0
      ? attention
      : { ...attention, title: `${attention.title} · ${failed} failed` };
  }

  if (failed > 0) {
    return {
      title:
        active !== undefined
          ? `${active.title} · ${failed} failed`
          : states.length === 1
            ? (states[0]?.title ?? "Tool failed")
            : `${failed} ${failed === 1 ? "tool failed" : "tools failed"}`,
      tone: "failure" as const,
    };
  }

  if (active !== undefined) return active;

  if (states.length === 1) return states[0] ?? { title: "Activity", tone: "success" as const };
  const stopped = states.filter((state) => state.tone === "stopped").length;

  if (stopped > 0) {
    return {
      title: `${stopped} ${stopped === 1 ? "tool stopped" : "tools stopped"}`,
      tone: "stopped" as const,
    };
  }

  const reads = new Set<string>();
  const edits = new Set<string>();
  const folders = new Set<string>();
  let commands = 0;
  let agents = 0;
  let other = 0;

  for (const part of parts) {
    if (
      part.kind !== "tool" ||
      part.state.phase !== "settled" ||
      part.state.outcome.kind !== "ok"
    ) {
      continue;
    }
    const tool = part.state.class;

    switch (tool.kind) {
      case "read":
        reads.add(tool.path);
        break;
      case "list":
        folders.add(tool.path);
        break;
      case "edit":
        edits.add(tool.path);
        break;
      case "shell":
        commands += 1;
        break;
      case "delegate":
        agents += 1;
        break;
      case "custom":
        other += 1;
        break;
      default: {
        const exhaustive: never = tool;

        return exhaustive;
      }
    }
  }

  const labels = [
    reads.size === 0 ? undefined : `Read ${reads.size} ${reads.size === 1 ? "file" : "files"}`,
    folders.size === 0
      ? undefined
      : `Listed ${folders.size} ${folders.size === 1 ? "folder" : "folders"}`,
    edits.size === 0 ? undefined : `Changed ${edits.size} ${edits.size === 1 ? "file" : "files"}`,
    commands === 0 ? undefined : `Ran ${commands} ${commands === 1 ? "command" : "commands"}`,
    agents === 0 ? undefined : `${agents} ${agents === 1 ? "agent action" : "agent actions"}`,
    other === 0 ? undefined : `${other} ${other === 1 ? "other action" : "other actions"}`,
  ].filter((label) => label !== undefined);

  return {
    title: labels.length === 0 ? "Thoughts" : labels.join(" · "),
    tone: "success" as const,
  };
}

const toneStates = {
  running: "working",
  attention: "needsYou",
  success: "finished",
  failure: "failed",
} as const satisfies Record<Exclude<ToolTone, "stopped">, RunState>;

function ActivityIcon({ tone }: { tone: ToolTone }) {
  if (tone === "stopped") {
    return <Glyph name="stop.circle.fill" size="activity" tone="secondaryLabel" />;
  }

  return <StatusGlyph status={toneStates[tone]} size="activity" />;
}

function outputBlocks(text: string): { blocks: string[]; lines: number } {
  const lines = text.split("\n");

  const blocks = Array.from({ length: Math.ceil(lines.length / OUTPUT_LINES) }, (_, index) =>
    lines.slice(index * OUTPUT_LINES, (index + 1) * OUTPUT_LINES).join("\n"),
  ).flatMap((block) =>
    block.length <= BLOCK_CHARACTERS ? [block] : (block.match(OVERLONG_BLOCK) ?? []),
  );

  return { blocks, lines: lines.length };
}

function Output({
  command,
  text,
  tail,
  whole,
  onShowAll,
}: {
  command: string | undefined;
  text: string | undefined;
  tail: boolean;
  whole: boolean;
  onShowAll: () => void;
}) {
  const theme = useTheme();
  const script = command === undefined ? [] : outputBlocks(`$ ${command}`).blocks;
  const output = text === undefined ? { blocks: [], lines: 0 } : outputBlocks(text);
  const cutOutput = !whole && output.blocks.length > 1;
  const cut = cutOutput || (!whole && script.length > 1);
  const textStyle = { ...typeScale.code, fontWeight: "400" as const, color: theme.label };

  const shown = cutOutput
    ? tail
      ? output.blocks.slice(-1)
      : output.blocks.slice(0, 1)
    : output.blocks;

  return (
    <html.div style={styles.output}>
      {(whole ? script : script.slice(0, 1)).map((block, index) => (
        <Text key={index} selectable style={{ ...textStyle, color: theme.secondaryLabel }}>
          {block}
        </Text>
      ))}
      {shown.map((block, index) => (
        <Text key={index} selectable style={textStyle}>
          {block}
        </Text>
      ))}
      {cut ? (
        <html.div style={styles.more}>
          <Button
            label={
              cutOutput && output.lines > 1 ? `Show all ${String(output.lines)} lines` : "Show all"
            }
            variant="secondary"
            size="regular"
            onPress={onShowAll}
          />
        </html.div>
      ) : null}
    </html.div>
  );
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

function Heading({
  toolClass,
  tense,
  running,
  names,
}: {
  toolClass: ToolClass;
  tense: ToolTense;
  running: boolean;
  names: ReadonlyMap<SessionId, string>;
}) {
  const role = running || toolClass.kind === "delegate" ? textStyles.rowTitle : textStyles.rowLabel;

  if (toolClass.kind === "delegate" || toolClass.kind === "custom") {
    return (
      <html.span style={[role, styles.clamp]}>
        {toolClass.kind === "delegate"
          ? toolTitle(toolClass, tense, delegateName(toolClass, names))
          : toolTitle(toolClass, tense)}
      </html.span>
    );
  }

  const verb = tense === "none" ? undefined : toolVerbs(toolClass)[tense];
  const noun = tense === "none" ? toolNoun(toolClass) : undefined;
  const subject = toolSubject(toolClass);

  return (
    <html.span style={[role, styles.clamp]}>
      {verb === undefined ? null : `${verb} `}
      {subject === undefined ? null : (
        <html.span style={[textStyles.mono, styles.plain]}>
          {toolClass.kind === "shell" ? condensedCommand(subject, undefined) : subject}
        </html.span>
      )}
      {noun === undefined ? null : ` ${noun}`}
    </html.span>
  );
}

type Destination = { kind: "file"; path: string } | { kind: "session"; id: SessionId };

function ActivityItem({
  part,
  session,
  last,
  delegateNames,
  outputRevealed,
  whole,
  onOpen,
  onToggleOutput,
  onShowAll,
}: {
  part: ActivityPart;
  session: SessionId;
  last: boolean;
  delegateNames: ReadonlyMap<SessionId, string>;
  outputRevealed: boolean;
  whole: boolean;
  onOpen: (destination: Destination) => void;
  onToggleOutput: () => void;
  onShowAll: () => void;
}) {
  const state = activityState(part, delegateNames);
  const tool = useWholeToolState(session, part.kind === "tool" ? part : undefined);
  const status = part.kind === "tool" ? toolStatus(part) : undefined;
  const progress = tool?.phase === "running" ? tool.progress?.text : undefined;
  const settled = tool?.phase === "settled" ? readOutput(tool.outcome) : undefined;
  const output = settled === "" ? undefined : settled;
  const shell = tool?.class.kind === "shell" ? tool.class : undefined;
  const prose = tool?.class.kind === "custom" || tool?.class.kind === "delegate";
  const child = tool?.class.kind === "delegate" ? tool.class.child : null;

  const changes =
    tool?.phase === "settled" && tool.changes !== null && tool.class.kind === "edit"
      ? { path: tool.class.path, added: tool.changes.added, removed: tool.changes.removed }
      : undefined;

  const destination: Destination | undefined =
    changes !== undefined
      ? { kind: "file", path: changes.path }
      : child === null
        ? undefined
        : { kind: "session", id: child };

  const shownOutput =
    shell !== undefined ||
    tool?.class.kind === "custom" ||
    state.tone === "failure" ||
    state.tone === "attention";

  const hidden = output !== undefined && !shownOutput && destination === undefined;
  const revealed = output !== undefined && (shownOutput || (hidden && outputRevealed));
  const shownProgress = progress === undefined || progress === "" ? undefined : progress;
  const terminal = shell !== undefined || shownProgress !== undefined || (revealed && !prose);

  const body =
    part.kind === "thinking" ? (
      <Markdown text={part.text} streaming={part.streaming} />
    ) : (
      <>
        {terminal ? (
          <Output
            command={shell?.command}
            text={shownProgress ?? (revealed && !prose ? output : undefined)}
            tail={shownProgress !== undefined}
            whole={whole}
            onShowAll={onShowAll}
          />
        ) : null}
        {revealed && prose ? (
          <ProseOutput text={output} whole={whole} onShowAll={onShowAll} />
        ) : null}
      </>
    );

  const hasBody = part.kind === "thinking" ? part.text !== "" : terminal || (revealed && prose);

  const subtitleWords = [
    tool?.class.kind === "delegate" ? "Subagent" : undefined,
    shell?.description,
    status?.word,
  ].filter((word) => word !== undefined);

  const subtitle =
    changes !== undefined && status?.word === undefined ? (
      <DiffStat added={changes.added} removed={changes.removed} />
    ) : subtitleWords.length === 0 ? undefined : (
      <html.span
        style={[
          textStyles.meta,
          styles.clamp,
          state.tone === "failure" && textTones.errorInk,
          state.tone === "attention" && textTones.needsYou,
        ]}
      >
        {subtitleWords.join(" · ")}
      </html.span>
    );

  const title =
    tool === undefined ? (
      <html.span
        style={[state.tone === "running" ? textStyles.rowTitle : textStyles.rowLabel, styles.clamp]}
      >
        {state.title}
      </html.span>
    ) : (
      <Heading
        toolClass={tool.class}
        tense={status?.tense ?? "none"}
        running={state.tone === "running"}
        names={delegateNames}
      />
    );

  const common = {
    leading: <ActivityIcon tone={state.tone} />,
    title,
    subtitle,
    height: "detail" as const,
    lane: "sheet" as const,
    separator: !(last || hasBody),
  };

  return (
    <>
      {destination !== undefined ? (
        <Row
          {...common}
          trailing={<Disclosure />}
          accessibilityLabel={`${state.title}. ${destination.kind === "file" ? "View changes" : "Open conversation"}`}
          onPress={() => onOpen(destination)}
        />
      ) : hidden ? (
        <Row
          {...common}
          accessibilityLabel={`${state.title}. ${outputRevealed ? "Hide output" : "Show output"}`}
          onPress={onToggleOutput}
        />
      ) : (
        <Row {...common} accessibilityLabel={state.title} />
      )}
      {hasBody ? (
        <Inset start="text" end="sheet">
          <html.div style={styles.body}>{body}</html.div>
        </Inset>
      ) : null}
    </>
  );
}

function ProseOutput({
  text,
  whole,
  onShowAll,
}: {
  text: string;
  whole: boolean;
  onShowAll: () => void;
}) {
  const output = outputBlocks(text);
  const cut = !whole && output.blocks.length > 1;

  return (
    <>
      <Markdown text={cut ? (output.blocks[0] ?? "") : text} />
      {cut ? (
        <html.div style={styles.more}>
          <Button label="Show all" variant="secondary" size="regular" onPress={onShowAll} />
        </html.div>
      ) : null}
    </>
  );
}

function toggled(ids: ReadonlySet<string>, id: string): ReadonlySet<string> {
  return ids.has(id) ? new Set([...ids].filter((known) => known !== id)) : new Set([...ids, id]);
}

/** The Activity sheet for one run: `run` is the activity row's id in the chat's transcript. */
export function ToolActivitySheet({
  sessionId,
  run,
  head,
}: {
  sessionId: SessionId;
  run: string | undefined;
  head: HeadName | undefined;
}) {
  const theme = useTheme();
  const { client } = useHost();
  const view = useChat(client, sessionId, head)?.view;

  const children = useSessions(client, {
    parents: { kind: "children", session: sessionId },
  })?.sessions;

  const delegateNames = indexDelegateNames(children ?? []);
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set());
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set());

  const activity =
    view === undefined
      ? undefined
      : conversationRows(view).find((row) => row.kind === "activity" && row.id === run);

  const parts = activity?.kind === "activity" ? activity.parts : [];

  const open = (destination: Destination) => {
    router.back();
    router.push(
      destination.kind === "file"
        ? `/changes/${sessionId}?path=${encodeURIComponent(destination.path)}`
        : `/chat/${destination.id}`,
    );
  };

  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1 }}>
      <SheetHeader title="Activity" onClose={() => router.back()} closeLabel="Close activity" />
      {parts.length > 0 ? (
        <LegendList
          data={parts}
          extraData={[revealed, whole, delegateNames]}
          keyExtractor={(part) => part.id}
          getItemType={(part) => part.kind}
          estimatedItemSize={rowHeights.detail}
          recycleItems={false}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingTop: space.control, paddingBottom: space.turn }}
          renderItem={({ item, index }) => (
            <ActivityItem
              part={item}
              session={sessionId}
              last={index === parts.length - 1}
              delegateNames={delegateNames}
              outputRevealed={revealed.has(item.id)}
              whole={whole.has(item.id)}
              onOpen={open}
              onToggleOutput={() => setRevealed(toggled(revealed, item.id))}
              onShowAll={() => setWhole(new Set([...whole, item.id]))}
            />
          )}
        />
      ) : view === undefined ? (
        <html.div style={styles.centered}>
          <Loader size={iconSizes.row} color={theme.secondaryLabel} />
        </html.div>
      ) : (
        <html.div style={styles.centered}>
          <Unavailable title="No activity" description="This run is no longer in the chat." />
        </html.div>
      )}
    </SafeAreaView>
  );
}

const styles = css.create({
  clamp: { lineClamp: 1, textAlign: "start" },
  plain: { fontWeight: 400 },
  body: {
    display: "flex",
    flexDirection: "column",
    gap: space.control,
    paddingBottom: space.slot,
  },
  output: {
    display: "flex",
    flexDirection: "column",
    paddingBlock: cards.insetBlock,
    paddingInline: space.slot,
    borderRadius: radii.code,
    borderCurve: "continuous",
    backgroundColor: tokens.opaqueCard,
    overflow: "hidden",
  },
  more: { display: "flex", flexDirection: "row", paddingTop: space.control },
  centered: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
  },
});
