import { css, html } from "react-strict-dom";
import type { IdChat, IdEntry } from "@nyte-ai/sdk/server";
import { Inset } from "../ui/layout.tsx";
import { space } from "../ui/theme.ts";
import { useChatPresentation } from "./active-chat.tsx";
import { useFork } from "./chat-actions.ts";
import { useChatTasks } from "./chat-tasks.tsx";
import { Markdown } from "./markdown.tsx";
import { openActivity } from "./open-activity.ts";
import { Text } from "@nyte-ai/ui/text";

/** An answer as plain full-width text at the gutter, with no fill. */
export function AnswerText({
  text,
  streaming,
  activity,
  fork,
}: {
  text: string;
  streaming: boolean;
  activity: IdEntry | undefined;
  /** The entry Fork From Here goes up to, for a turn's final answer. */
  fork?: IdEntry | undefined;
}) {
  const { chat, fresh } = useChatPresentation();
  const forkChat = useFork();

  if (!/\S/u.test(text)) return null;

  return (
    <Inset start="composer" end="composer">
      <Markdown
        text={text}
        streaming={streaming && fresh}
        copyMessage
        onViewActivity={activity === undefined ? undefined : () => openActivity(chat, activity)}
        onFork={fork === undefined ? undefined : () => forkChat(fork)}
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
  relayed: { display: "flex", flexDirection: "column", gap: space.tight },
});
