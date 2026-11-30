import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import { SymbolView } from "expo-symbols";
import type { SFSymbol } from "expo-symbols";
import { useState } from "react";
import { ScrollView, useWindowDimensions } from "react-native";
import { css, html } from "react-strict-dom";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { SessionId } from "@nyte-ai/sdk";
import { formatWholeDuration } from "@nyte-ai/plugin/client/presentation";
import { useHost } from "../computers/host-context.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { SectionHeader } from "../ui/section-header.tsx";
import { Group, GroupRow } from "../ui/group.tsx";
import { IconTile } from "../ui/icon-tile.tsx";
import { statusLabels, formatActivity } from "../inbox/sessions.ts";
import { latestChangedTurn, turnAnswer } from "./turn-changes.ts";
import { confirmMergeRequest, MERGE_PROMPT } from "./merge-request.ts";
import { useRemoteChat } from "../chat/remote-chat.ts";
import { askToMerge, returnedDraft } from "../answers/send-answer.ts";
import { useChatDraft } from "../composer/drafts.ts";
import { Markdown } from "../chat/markdown.tsx";
import { chatMark, openQuestion } from "../chat/view-helpers.ts";
import { controls, list, useTheme, spacing, textStyles, tokens } from "../ui/theme.ts";
import { Loader } from "../ui/loader.tsx";

function dirname(path: string): string {
  const slash = path.lastIndexOf("/");

  return slash <= 0 ? "" : path.slice(0, slash);
}

function basename(path: string): string {
  const slash = path.lastIndexOf("/");

  return slash < 0 ? path : path.slice(slash + 1);
}

export function ReviewScreen({ sessionId }: { sessionId: SessionId }) {
  const theme = useTheme();
  const { client, connection } = useHost();
  const insets = useSafeAreaInsets();
  const chat = useRemoteChat(client, sessionId);
  const [, setDraft] = useChatDraft(sessionId);
  const [merging, setMerging] = useState(false);
  const [mergeError, setMergeError] = useState<string>();
  const [now] = useState(() => Date.now());
  const summaryWidth = useWindowDimensions().width - (list.groupMargin + list.groupInset) * 2;

  const view = chat.state;
  const changes = view?.changes ?? [];

  const changedTurn = view === undefined ? undefined : latestChangedTurn(view);

  const summary =
    view === undefined || changedTurn === undefined ? undefined : turnAnswer(view, changedTurn);

  const info = chat.info;
  const execution = view?.execution;
  const run = execution === undefined || execution.kind === "idle" ? undefined : execution.run;
  const waiting = view === undefined ? undefined : openQuestion(view);
  const running = run !== undefined;
  const mark = chatMark(info, execution);
  const added = changes.reduce((total, file) => total + file.added, 0);
  const removed = changes.reduce((total, file) => total + file.removed, 0);
  const ended = execution?.kind === "idle" ? execution.lastRun?.end.kind : undefined;
  const outcome = ended === "stopped" ? "aborted" : ended;

  const readiness: { headline: string; symbol: SFSymbol; tint: string; detail: string } =
    mark === "waiting" || (!running && waiting !== undefined)
      ? {
          headline: "Needs your answer",
          symbol: "questionmark.circle.fill",
          tint: theme.warning,
          detail: "Waiting for your answer",
        }
      : running
        ? {
            headline: "Agent is working",
            symbol: "clock",
            tint: theme.muted,
            detail: `${statusLabels[mark]}${run === undefined ? "" : ` \u00B7 ${formatWholeDuration(now - run.startedAt)}`}`,
          }
        : changes.length === 0
          ? {
              headline: "No file changes",
              symbol: "doc",
              tint: theme.muted,
              detail: "The agent hasn't edited files in this conversation.",
            }
          : outcome === "failed"
            ? {
                headline: "Failed with changes",
                symbol: "xmark.circle.fill",
                tint: theme.danger,
                detail: "The run failed.",
              }
            : outcome === "aborted"
              ? {
                  headline: "Stopped with changes",
                  symbol: "stop.circle.fill",
                  tint: theme.muted,
                  detail: "Stopped. Check the diff first.",
                }
              : {
                  headline: "Ready for review",
                  symbol: "checkmark.circle.fill",
                  tint: theme.success,
                  detail:
                    changedTurn === undefined || changedTurn.endedAt === null
                      ? "Finished"
                      : `Finished in ${formatWholeDuration(changedTurn.endedAt - changedTurn.startedAt)}`,
                };

  async function merge() {
    if (merging) return;
    setMerging(true);
    setMergeError(undefined);

    const asked = await askToMerge(
      () => chat.send(MERGE_PROMPT),
      () => setDraft((current) => returnedDraft(current, MERGE_PROMPT)),
    );

    setMerging(false);

    if (asked?.kind === "back") router.back();

    if (asked?.kind === "failed") setMergeError(asked.error);
  }

  if (chat.state === undefined) {
    return (
      <html.div style={[styles.centered, styles.topInset(insets.top)]}>
        {chat.error !== undefined ? (
          <EmptyState title="Couldn't load review" description={chat.error} />
        ) : (
          <Loader size={20} color={theme.muted} />
        )}
      </html.div>
    );
  }

  const readinessRow = (
    <>
      <SymbolView
        name={readiness.symbol}
        type="hierarchical"
        size={controls.icon}
        tintColor={readiness.tint}
      />
      <html.div style={styles.fileText}>
        <html.span style={textStyles.body}>{readiness.headline}</html.span>
        <html.span style={textStyles.caption}>
          {waiting !== undefined
            ? "Answer in the chat."
            : merging
              ? "Asking the agent to merge…"
              : readiness.detail}
        </html.span>
      </html.div>
    </>
  );

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.grouped }}
      contentContainerStyle={{ flexGrow: 1 }}
      contentInsetAdjustmentBehavior="automatic"
    >
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="arrow.triangle.merge"
          accessibilityLabel="Ask to merge"
          variant="prominent"
          tintColor={theme.merge}
          hidden={changes.length === 0 || waiting !== undefined}
          disabled={running || merging}
          onPress={() => confirmMergeRequest({ host: connection.name, onSend: () => void merge() })}
        />
      </Stack.Toolbar>
      <html.div style={[styles.page, styles.bottomInset(insets.bottom)]}>
        <html.div style={styles.intro}>
          <html.h1 style={[textStyles.title, styles.title]}>
            {info?.name || "Untitled conversation"}
          </html.h1>
          <html.span style={[textStyles.caption, styles.meta]}>
            <html.span style={styles.added}>{`+${String(added)} `}</html.span>
            <html.span style={styles.removed}>{`\u2212${String(removed)}`}</html.span>
            {` \u00B7 ${String(changes.length)} ${changes.length === 1 ? "file" : "files"}`}
            {info === undefined
              ? ""
              : formatActivity(info.lastActivityAt, now) === "Now"
                ? " \u00B7 just now"
                : ` \u00B7 ${formatActivity(info.lastActivityAt, now)} ago`}
          </html.span>
        </html.div>
        <Group>
          {waiting !== undefined ? (
            <GroupRow href={`/chat/${sessionId}`} trail="push">
              {readinessRow}
            </GroupRow>
          ) : (
            <GroupRow>{readinessRow}</GroupRow>
          )}
        </Group>
        {mergeError !== undefined && (
          <html.p role="alert" style={[textStyles.error, styles.note]}>
            {mergeError}
          </html.p>
        )}
        {changes.length > 0 && (
          <html.div>
            <SectionHeader label="Changed files" first />
            <Group>
              {changes.map((file) => (
                <GroupRow
                  key={file.path}
                  href={`/changes/${sessionId}?path=${encodeURIComponent(file.path)}`}
                  trail="push"
                >
                  <IconTile name="doc.text.fill" />
                  <html.div style={styles.fileText}>
                    <html.span style={[textStyles.body, styles.fileName]}>
                      {basename(file.path)}
                    </html.span>
                    <html.span style={[textStyles.caption, styles.path]}>
                      {dirname(file.path)}
                    </html.span>
                  </html.div>
                  <html.span style={[textStyles.caption, styles.totals]}>
                    <html.span style={styles.added}>{`+${String(file.added)} `}</html.span>
                    <html.span style={styles.removed}>{`\u2212${String(file.removed)}`}</html.span>
                  </html.span>
                </GroupRow>
              ))}
            </Group>
          </html.div>
        )}
        {summary !== undefined && summary !== "" && (
          <html.div>
            <SectionHeader label="Agent summary" first />
            <html.div style={styles.summary}>
              <Markdown text={summary} width={summaryWidth} />
            </html.div>
          </html.div>
        )}
      </html.div>
    </ScrollView>
  );
}

const styles = css.create({
  page: {
    display: "flex",
    flexDirection: "column",
    paddingTop: spacing.sm,
    gap: list.groupSectionGap,
  },
  bottomInset: (bottom: number) => ({ paddingBottom: bottom + spacing.lg }),
  centered: {
    flexGrow: 1,
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    gap: spacing.lg,
    padding: spacing.xl,
    backgroundColor: tokens.grouped,
  },
  topInset: (top: number) => ({ paddingTop: top + spacing.xl }),
  intro: {
    display: "flex",
    flexDirection: "column",
    gap: spacing.xs,
    paddingInline: list.groupMargin + list.groupInset,
  },
  title: { margin: 0, lineClamp: 3, textAlign: "start" },
  meta: { textAlign: "start", fontVariant: "tabular-nums" },
  note: { margin: 0, paddingInline: list.groupMargin + list.groupInset },
  totals: { flexShrink: 0, fontVariant: "tabular-nums" },
  added: { color: tokens.success },
  removed: { color: tokens.danger },
  fileText: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    alignItems: "flex-start",
    gap: 2,
  },
  fileName: { lineClamp: 1, textAlign: "start" },
  path: { lineClamp: 1, textAlign: "start" },
  summary: { paddingInline: list.groupMargin + list.groupInset },
});
