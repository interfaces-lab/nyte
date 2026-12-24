import { Pressable } from "react-native";
import { Link } from "expo-router";
import { css, html } from "react-strict-dom";
import type { IdEntry, StoreEnd } from "@nyte-ai/sdk/server";
import { entryText, mayHoldIslands, replySegments } from "@nyte-ai/sdk/view";
import type { ClippedText, ReplySegment } from "@nyte-ai/sdk/view";
import { Inset } from "../ui/layout.tsx";
import { space } from "../ui/theme.ts";
import { useChatPresentation } from "./active-chat.tsx";
import { SUBAGENT_TITLE } from "./agent-status.ts";
import { useFork } from "./chat-actions.ts";
import { useChatTasks } from "./chat-tasks.tsx";
import { Markdown } from "./markdown.tsx";
import { openActivity } from "./open-activity.ts";
import { ReplyIsland } from "./reply-island.tsx";
import type { TranscriptRow, WorkWords } from "./transcript-items.ts";
import { lineHitSlop } from "./transcript-sizes.ts";
import { useWholeEntry } from "./use-whole-entry.ts";
import { WorkLineBody } from "./work-line.tsx";

export function AnswerText({
  text: shownText,
  cut,
  segments: shownSegments,
  streaming,
  activity,
  fork,
}: {
  text: string;
  cut: ClippedText | undefined;
  segments?: readonly ReplySegment[] | undefined;
  streaming: boolean;
  activity: IdEntry | undefined;
  fork?: IdEntry | undefined;
}) {
  const { chat, fresh } = useChatPresentation();
  const forkChat = useFork();
  const whole = useWholeEntry(chat, cut?.entry);
  const text = whole === undefined ? shownText : entryText(whole, cut?.part);

  if (!/\S/u.test(text)) return null;

  const onViewActivity = activity === undefined ? undefined : () => openActivity(chat, activity);
  const onFork = fork === undefined ? undefined : () => forkChat(fork);
  const segments =
    whole !== undefined && mayHoldIslands(text)
      ? replySegments([{ id: whole.id, live: false, markdown: text }])
      : shownSegments;
  const shown: readonly ReplySegment[] = segments ?? [{ kind: "text", markdown: text }];

  return (
    <Inset start="composer" end="composer">
      <html.div style={styles.segments}>
        {shown.map((segment, index) =>
          segment.kind === "island" ? (
            <ReplyIsland
              key={segment.key}
              source={segment.source}
              draftKey={segment.draft}
              call={segment.call}
            />
          ) : (
            <Markdown
              key={`text:${String(index)}`}
              text={segment.markdown}
              streaming={streaming && fresh && index === shown.length - 1}
              copyMessage
              copyText={text}
              onViewActivity={onViewActivity}
              onFork={onFork}
            />
          ),
        )}
      </html.div>
    </Inset>
  );
}

const REPORT_ENDS = {
  completed: { tone: "done", lead: "Done" },
  failed: { tone: "failed", lead: "Failed" },
  stopped: { tone: "stopped", lead: "Stopped" },
} as const satisfies Record<StoreEnd, Pick<WorkWords, "tone" | "lead">>;

export function RelayedMessage({ row }: { row: Extract<TranscriptRow, { kind: "relayed" }> }) {
  const { from, text, end = "completed", note } = row;
  const sender = useChatTasks().agents.find((agent) => agent.id === from)?.title ?? SUBAGENT_TITLE;
  const words: WorkWords = { ...REPORT_ENDS[end], detail: sender, note };

  return (
    <Inset start="composer" end="composer">
      <html.div style={styles.relayed}>
        <Link href={`/chat/${from}`} asChild>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={[words.lead, sender, note].filter(Boolean).join(" ")}
            accessibilityHint="Opens its chat"
            hitSlop={lineHitSlop}
          >
            {({ pressed }) => <WorkLineBody words={words} pressed={pressed} opens />}
          </Pressable>
        </Link>
        {note === undefined && /\S/u.test(text) ? <Markdown text={text} copyMessage /> : null}
      </html.div>
    </Inset>
  );
}

const styles = css.create({
  segments: { display: "flex", flexDirection: "column", gap: space.slot },
  relayed: { display: "flex", flexDirection: "column", gap: space.tight },
});
