import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import { useState } from "react";
import type { ReactNode } from "react";
import { ScrollView, useWindowDimensions } from "react-native";
import { css, html } from "react-strict-dom";
import type { SessionId } from "@nyte-ai/sdk";
import { formatWholeDuration } from "@nyte-ai/plugin/client/presentation";
import { useHost } from "../computers/host-context.tsx";
import { statusLabels, formatActivity } from "../inbox/sessions.ts";
import { latestChangedTurn, turnAnswer } from "./turn-changes.ts";
import { confirmMergeRequest, MERGE_PROMPT } from "./merge-request.ts";
import { FileRow } from "./file-row.tsx";
import { useRemoteChat } from "../chat/remote-chat.ts";
import { askToMerge, returnedDraft } from "../answers/send-answer.ts";
import { useChatDraft } from "../composer/drafts.ts";
import { Markdown } from "../chat/markdown.tsx";
import { chatMark, openQuestion } from "../chat/view-helpers.ts";
import { DiffStat } from "./diff-stat.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { SettingsGroup } from "../ui/group.tsx";
import { Inset } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { Disclosure, Row } from "../ui/row.tsx";
import { Unavailable } from "../ui/unavailable.tsx";
import { useTheme, space, iconSizes, textStyles, textTones } from "../ui/theme.ts";

interface Readiness {
  headline: string;
  glyph: ReactNode;
  tone: "needsYou" | "errorInk" | undefined;
  detail: string;
}

export function ReviewScreen({ sessionId }: { sessionId: SessionId }) {
  const theme = useTheme();
  const { client, host } = useHost();
  const chat = useRemoteChat(client, sessionId);
  const [, setDraft] = useChatDraft(sessionId);
  const [merging, setMerging] = useState(false);
  const [mergeError, setMergeError] = useState<string>();
  const [now] = useState(() => Date.now());
  const summaryWidth = useWindowDimensions().width - space.gutter * 4;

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

  const readiness: Readiness =
    mark === "waiting" || (!running && waiting !== undefined)
      ? {
          headline: "Needs your answer",
          glyph: <StatusGlyph status="needsYou" />,
          tone: "needsYou",
          detail: "Waiting for your answer",
        }
      : running
        ? {
            headline: "Agent is working",
            glyph: <StatusGlyph status="working" />,
            tone: undefined,
            detail: `${statusLabels[mark]}${run === undefined ? "" : ` \u00B7 ${formatWholeDuration(now - run.startedAt)}`}`,
          }
        : changes.length === 0
          ? {
              headline: "No file changes",
              glyph: <Glyph name="doc" tone="secondaryLabel" />,
              tone: undefined,
              detail: "The agent hasn’t edited files in this conversation.",
            }
          : outcome === "failed"
            ? {
                headline: "Failed with changes",
                glyph: <StatusGlyph status="failed" />,
                tone: "errorInk",
                detail: "The run failed.",
              }
            : outcome === "aborted"
              ? {
                  headline: "Stopped with changes",
                  glyph: <Glyph name="stop.circle.fill" tone="secondaryLabel" />,
                  tone: undefined,
                  detail: "Stopped. Check the diff first.",
                }
              : {
                  headline: "Ready for review",
                  glyph: <StatusGlyph status="finished" />,
                  tone: undefined,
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
      <html.div style={styles.centered}>
        {chat.error !== undefined ? (
          <Unavailable title="Couldn’t load review" description={chat.error} />
        ) : (
          <html.div role="status" style={styles.reading}>
            <Loader size={iconSizes.status} color={theme.secondaryLabel} />
            <html.span style={[textStyles.content, textTones.secondaryLabel]}>
              {`Reading changes from ${host.name}…`}
            </html.span>
          </html.div>
        )}
      </html.div>
    );
  }

  const activity =
    info === undefined
      ? undefined
      : formatActivity(info.lastActivityAt, now) === "Now"
        ? "just now"
        : `${formatActivity(info.lastActivityAt, now)} ago`;

  const facts = [
    `${String(changes.length)} ${changes.length === 1 ? "file" : "files"}`,
    activity ?? "",
  ]
    .filter((part) => part !== "")
    .join(" \u00B7 ");

  const status = {
    leading: readiness.glyph,
    title: (
      <html.span
        style={[
          textStyles.rowLabel,
          readiness.tone === undefined ? null : textTones[readiness.tone],
          styles.start,
        ]}
      >
        {readiness.headline}
      </html.span>
    ),
    subtitle:
      waiting !== undefined
        ? "Answer in the chat."
        : merging
          ? "Asking the agent to merge…"
          : readiness.detail,
    height: "double",
    separator: false,
  } as const;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.groupedSheet }}
      contentContainerStyle={{ flexGrow: 1, paddingBottom: space.section }}
      contentInsetAdjustmentBehavior="automatic"
    >
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="arrow.triangle.merge"
          accessibilityLabel="Ask to merge"
          variant="prominent"
          tintColor={theme.selectedAccent}
          hidden={changes.length === 0 || waiting !== undefined}
          disabled={running || merging}
          onPress={() => confirmMergeRequest({ host: host.name, onSend: () => void merge() })}
        />
      </Stack.Toolbar>
      <Inset>
        <html.div style={styles.intro}>
          <html.h1 style={[textStyles.sheetTitle, styles.title]}>
            {info?.name || "Untitled conversation"}
          </html.h1>
          <html.p style={[textStyles.meta, styles.start]}>
            {added === 0 && removed === 0 ? null : (
              <>
                <DiffStat added={added} removed={removed} />
                {" \u00B7 "}
              </>
            )}
            {facts}
          </html.p>
        </html.div>
      </Inset>
      <SettingsGroup error={mergeError}>
        {waiting === undefined ? (
          <Row {...status} />
        ) : (
          <Row {...status} href={`/chat/${sessionId}`} trailing={<Disclosure />} />
        )}
      </SettingsGroup>
      {changes.length > 0 && (
        <SettingsGroup header="Changed files">
          {changes.map((file, index) => (
            <FileRow
              key={file.path}
              path={file.path}
              status={file.status}
              added={file.added}
              removed={file.removed}
              last={index === changes.length - 1}
              href={`/changes/${sessionId}?path=${encodeURIComponent(file.path)}`}
            />
          ))}
        </SettingsGroup>
      )}
      {summary !== undefined && summary !== "" && (
        <SettingsGroup header="Agent summary">
          <Inset>
            <html.div style={styles.summary}>
              <Markdown text={summary} width={summaryWidth} />
            </html.div>
          </Inset>
        </SettingsGroup>
      )}
    </ScrollView>
  );
}

const styles = css.create({
  centered: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "stretch",
    height: "100%",
  },
  reading: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.control,
    paddingBlock: space.empty,
  },
  intro: {
    display: "flex",
    flexDirection: "column",
    gap: space.tight,
    paddingTop: space.tight,
    paddingBottom: space.control,
  },
  title: { margin: 0, lineClamp: 3, textAlign: "start" },
  start: { margin: 0, textAlign: "start" },
  summary: { paddingBlock: space.slot },
});
