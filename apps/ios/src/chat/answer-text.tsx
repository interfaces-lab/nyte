import { css, html } from "react-strict-dom";
import { Inset } from "../ui/layout.tsx";
import { space, textStyles } from "../ui/theme.ts";
import { useActiveChat, useChatPresentation } from "./active-chat.tsx";
import { Markdown } from "./markdown.tsx";
import { openActivity } from "./open-activity.ts";
import type { Reporter } from "./transcript.ts";

/** An answer as plain full-width text at the gutter, with no fill. */
export function AnswerText({
  text,
  streaming,
  activity,
}: {
  text: string;
  streaming: boolean;
  activity: string | undefined;
}) {
  const { session, head, fresh } = useChatPresentation();

  if (!/\S/u.test(text)) return null;

  return (
    <Inset>
      <Markdown
        text={text}
        streaming={streaming && fresh}
        copyMessage
        onViewActivity={
          activity === undefined ? undefined : () => openActivity(session, head, activity)
        }
      />
    </Inset>
  );
}

/** A report a subagent or a background job sent into this chat, as answer text under its sender. */
export function RelayedMessage({ from, text }: { from: Reporter; text: string }) {
  const children = useActiveChat().children;

  const sender =
    from.kind === "job"
      ? "Background job"
      : (children.find((child) => child.id === from.session)?.name ?? "Subagent");

  return (
    <Inset>
      <html.div style={styles.relayed}>
        <html.span style={textStyles.meta}>{`${sender} reports`}</html.span>
        {/\S/u.test(text) ? <Markdown text={text} copyMessage /> : null}
      </html.div>
    </Inset>
  );
}

const styles = css.create({
  relayed: { display: "flex", flexDirection: "column", gap: space.tight },
});
