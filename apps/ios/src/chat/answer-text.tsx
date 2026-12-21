import { css, html } from "react-strict-dom";
import type { IdChat, IdEntry } from "@nyte-ai/sdk/server";
import type { ReplySegment } from "@nyte-ai/sdk/view";
import { Inset } from "../ui/layout.tsx";
import { space } from "../ui/theme.ts";
import { useChatPresentation } from "./active-chat.tsx";
import { useFork } from "./chat-actions.ts";
import { useChatTasks } from "./chat-tasks.tsx";
import { Markdown } from "./markdown.tsx";
import { openActivity } from "./open-activity.ts";
import { ReplyIsland } from "./reply-island.tsx";
import { Text } from "@nyte-ai/ui/text";

/** An answer as plain full-width text at the gutter, with no fill. */
export function AnswerText({
  text,
  segments,
  streaming,
  activity,
  fork,
}: {
  text: string;
  /** The text cut at its `ui` islands, which draw in place, when it holds any. */
  segments?: readonly ReplySegment[] | undefined;
  streaming: boolean;
  activity: IdEntry | undefined;
  /** The entry Fork From Here goes up to, for a turn's final answer. */
  fork?: IdEntry | undefined;
}) {
  const { chat, fresh } = useChatPresentation();
  const forkChat = useFork();

  if (!/\S/u.test(text)) return null;

  const onViewActivity = activity === undefined ? undefined : () => openActivity(chat, activity);
  const onFork = fork === undefined ? undefined : () => forkChat(fork);

  if (segments !== undefined) {
    return (
      <Inset start="composer" end="composer">
        <html.div style={styles.segments}>
          {segments.map((segment, index) =>
            segment.kind === "island" ? (
              <ReplyIsland key={segment.key} island={segment} />
            ) : (
              <Markdown
                key={`text:${String(index)}`}
                text={segment.markdown}
                streaming={streaming && fresh && index === segments.length - 1}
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

  return (
    <Inset start="composer" end="composer">
      <Markdown
        text={text}
        streaming={streaming && fresh}
        copyMessage
        onViewActivity={onViewActivity}
        onFork={onFork}
      />
    </Inset>
  );
}

/** A report a subagent sent into this chat, as answer text under its sender. */
export function RelayedMessage({ from, text }: { from: IdChat; text: string }) {
  const sender = useChatTasks().agents.find((agent) => agent.id === from)?.title ?? "Subagent";

  return (
    <Inset start="composer" end="composer">
      <html.div style={styles.relayed}>
        <Text size="base" tone="secondary" tabular>{`${sender} reports`}</Text>
        {/\S/u.test(text) ? <Markdown text={text} copyMessage /> : null}
      </html.div>
    </Inset>
  );
}

const styles = css.create({
  segments: { display: "flex", flexDirection: "column", gap: space.slot },
  relayed: { display: "flex", flexDirection: "column", gap: space.tight },
});
