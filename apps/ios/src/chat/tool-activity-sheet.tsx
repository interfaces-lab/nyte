import { useState } from "react";
import { ScrollView, Text } from "react-native";
import { Host, RNHostView } from "@expo/ui";
import { BottomSheet, Group } from "@expo/ui/swift-ui";
import {
  presentationBackground,
  presentationDetents,
  presentationDragIndicator,
} from "@expo/ui/swift-ui/modifiers";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { LegendList } from "@legendapp/list/react-native";
import { css, html } from "react-strict-dom";
import type { SessionId, ToolClass, ToolOutcome } from "@nyte-ai/sdk";
import {
  condensedCommand,
  toolNoun,
  toolStatus,
  toolSubject,
  toolTitle,
  toolVerbs,
} from "@nyte-ai/plugin/client/presentation";
import type { ToolTense, ToolTone } from "@nyte-ai/plugin/client/presentation";
import { DiffStat } from "../ui/badge.tsx";
import { Glyph, StateGlyph } from "../ui/glyph.tsx";
import type { State } from "../ui/glyph.tsx";
import { Gutter } from "../ui/layout.tsx";
import { Accessory, Lane, Row } from "../ui/row.tsx";
import { SheetHeader } from "../ui/sheet.tsx";
import {
  cardParts,
  radii,
  space,
  textStyles,
  textTones,
  tokens,
  typeScale,
  useTheme,
} from "../ui/theme.ts";
import { delegateName } from "./delegate-names.ts";
import { Markdown } from "./markdown.tsx";
import type { ActivityPart, ChatRow } from "./transcript-rows.ts";
import { useWholeToolState } from "./use-whole-tool-state.ts";

export function useActivitySheet(rows: readonly ChatRow[]) {
  const [selected, setSelected] = useState<Extract<ChatRow, { kind: "activity" }>>();
  const [open, setOpen] = useState(false);
  const current = rows.find((row) => row.kind === "activity" && row.id === selected?.id);

  if (open && current?.kind === "activity" && current !== selected) setSelected(current);

  const openActivity = (row: Extract<ChatRow, { kind: "activity" }>) => {
    setSelected(row);
    setOpen(true);
  };

  return { open, parts: selected?.parts ?? [], openActivity, close: () => setOpen(false) };
}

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
} as const satisfies Record<Exclude<ToolTone, "stopped">, State>;

function ActivityIcon({ tone }: { tone: ToolTone }) {
  if (tone === "stopped") return <Glyph name="stop.circle.fill" size="activity" tone="neutral" />;

  return <StateGlyph state={toneStates[tone]} size="activity" />;
}

function Output({ command, text }: { command: string | undefined; text: string | undefined }) {
  const theme = useTheme();

  return (
    <html.div style={styles.output}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator
        contentContainerStyle={{
          paddingVertical: cardParts.insetBlock,
          paddingHorizontal: space.slot,
        }}
      >
        <Text selectable style={{ ...typeScale.code, fontWeight: "400", color: theme.label }}>
          {command === undefined ? null : (
            <Text style={{ color: theme.secondaryLabel }}>{`$ ${command}`}</Text>
          )}
          {command !== undefined && text !== undefined ? "\n" : null}
          {text}
        </Text>
      </ScrollView>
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
  open,
  last,
  delegateNames,
  onOpen,
}: {
  part: ActivityPart;
  session: SessionId;
  open: boolean;
  last: boolean;
  delegateNames: ReadonlyMap<SessionId, string>;
  onOpen: (destination: Destination) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const state = activityState(part, delegateNames);
  const tool = useWholeToolState(session, part.kind === "tool" ? part : undefined, open);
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
  const revealed = output !== undefined && (shownOutput || (hidden && expanded));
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
          />
        ) : null}
        {revealed && prose ? <Markdown text={output} /> : null}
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
          state.tone === "failure" && textTones.error,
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
    last: last || hasBody,
  };

  return (
    <>
      {destination !== undefined ? (
        <Row
          {...common}
          accessory={<Accessory kind="push" />}
          label={`${state.title}. ${destination.kind === "file" ? "View changes" : "Open conversation"}`}
          onPress={() => onOpen(destination)}
        />
      ) : hidden ? (
        <Row
          {...common}
          label={`${state.title}. ${expanded ? "Hide output" : "Show output"}`}
          onPress={() => setExpanded(!expanded)}
        />
      ) : (
        <Row {...common} label={state.title} />
      )}
      {hasBody ? (
        <Gutter start="column" end="inset">
          <html.div style={styles.body}>{body}</html.div>
        </Gutter>
      ) : null}
    </>
  );
}

export function ToolActivitySheet({
  open,
  session,
  parts,
  delegateNames,
  onClose,
  onOpenFile,
  onOpenSession,
}: {
  open: boolean;
  session: SessionId;
  parts: readonly ActivityPart[];
  delegateNames: ReadonlyMap<SessionId, string>;
  onClose: () => void;
  onOpenFile: (path: string) => void;
  onOpenSession: (session: SessionId) => void;
}) {
  const theme = useTheme();
  const [pending, setPending] = useState<Destination>();

  return (
    <Host style={{ position: "absolute" }} pointerEvents="none">
      <BottomSheet
        isPresented={open}
        onIsPresentedChange={(presented) => {
          if (!presented) onClose();
        }}
        onDismiss={() => {
          if (pending === undefined) return;
          setPending(undefined);

          if (pending.kind === "file") onOpenFile(pending.path);
          else onOpenSession(pending.id);
        }}
      >
        <Group
          modifiers={[
            presentationDetents(["large"]),
            presentationDragIndicator("visible"),
            presentationBackground(theme.elevated),
          ]}
        >
          <RNHostView>
            <SafeAreaProvider>
              <SafeAreaView edges={["bottom"]} style={{ flex: 1, backgroundColor: theme.elevated }}>
                <SheetHeader title="Activity" onClose={onClose} closeLabel="Close activity" />
                <Lane kind="sheet">
                  <LegendList
                    data={parts}
                    extraData={open}
                    keyExtractor={(part) => part.id}
                    getItemType={(part) => part.kind}
                    estimatedItemSize={56}
                    recycleItems={false}
                    style={{ flex: 1 }}
                    contentContainerStyle={{
                      paddingTop: space.control,
                      paddingBottom: space.turn,
                    }}
                    renderItem={({ item, index }) => (
                      <ActivityItem
                        part={item}
                        session={session}
                        open={open}
                        last={index === parts.length - 1}
                        delegateNames={delegateNames}
                        onOpen={(destination) => {
                          setPending(destination);
                          onClose();
                        }}
                      />
                    )}
                  />
                </Lane>
              </SafeAreaView>
            </SafeAreaProvider>
          </RNHostView>
        </Group>
      </BottomSheet>
    </Host>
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
    borderRadius: radii.code,
    borderCurve: "continuous",
    backgroundColor: tokens.opaqueCard,
    overflow: "hidden",
  },
});
