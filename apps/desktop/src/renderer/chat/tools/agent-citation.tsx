import { create, props } from "@stylexjs/stylex";
import { useContext } from "react";
import type { ReactElement, ReactNode } from "react";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { chatModelChoice, placeName, taskStateForChat } from "@nyte-ai/sdk/view";
import { Icon } from "@nyte-ai/ui/icon";
import { PreviewCard, PreviewCardContent, PreviewCardTrigger } from "@nyte-ai/ui/preview-card";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { modelDisplayName, modelIcon } from "../../models/picker-state.ts";
import { AgentCitationContext } from "../../shared/prose.tsx";
import type { AgentCitation } from "../../shared/prose.tsx";
import { proseStyles } from "../../shared/prose.stylex.ts";
import { TaskMark } from "../../shared/task-mark.tsx";
import { useTranscriptScope } from "../transcript-context.ts";
import { SubagentsContext } from "./subagent-call.tsx";
import type { Subagents } from "./subagent-call.tsx";

const styles = create({
  lead: { whiteSpace: "nowrap" },
  popup: { maxWidth: "min(280px, var(--available-width))" },
  card: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1_5,
  },
  title: { fontWeight: type.weightMedium },
  detail: {
    display: "grid",
    gridTemplateColumns: "16px minmax(0, 1fr)",
    alignItems: "center",
    columnGap: space.s2,
    color: role.contentSecondary,
  },
});

function CitationModel({
  chat,
  models,
}: {
  readonly chat: ChatsRow;
  readonly models: Subagents["models"];
}): ReactElement | null {
  const model = chatModelChoice(models?.default, chat).model;
  const name = modelDisplayName(models, chat.model);

  if (model === undefined || name === undefined) return null;

  return (
    <span {...props(styles.detail)}>
      <Icon name={modelIcon(model)} size="xs" />
      <span {...props(truncate)}>{name}</span>
    </span>
  );
}

/**
 * An `agent:` link in a reply, drawn as the agent it names: its mark while it works, waits or has
 * failed, its title, and on hover the folder and model it runs with. It opens the agent's chat.
 */
export function AgentCitationLink({
  session,
  label,
}: {
  readonly session: string;
  readonly label: string;
}): ReactElement {
  const subagents = useContext(SubagentsContext);
  const parent = useTranscriptScope()?.chatId;
  const chat = subagents?.family.rows.find((row) => row.id === session);
  const title = chat?.title ?? "Subagent";
  const name = label === "" || label === session ? title : label;
  const state = chat === undefined ? "done" : taskStateForChat(chat, subagents?.blocked);

  const link = (
    <a
      href={`agent:${session}`}
      data-citation="agent"
      {...props(intent.primary, proseStyles.link)}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (parent !== undefined) subagents?.open(session, parent, chat);
      }}
    >
      <span {...props(styles.lead)}>
        <span aria-hidden="true" {...props(proseStyles.linkIcon)}>
          {state === "done" ? <Icon name="agent" size="xs" /> : <TaskMark state={state} />}
        </span>
        {name}
      </span>
    </a>
  );

  if (chat === undefined) return link;

  return (
    <PreviewCard>
      <PreviewCardTrigger delay={400} render={link} />
      <PreviewCardContent side="bottom" align="start" xstyle={styles.popup}>
        <div {...props(text.sm, styles.card)}>
          <span {...props(styles.title)}>{title}</span>
          {chat.folder !== undefined && (
            <span title={chat.folder} {...props(styles.detail)}>
              <Icon name="folder" size="xs" />
              <span {...props(truncate)}>{placeName(chat.folder, undefined)}</span>
            </span>
          )}
          <CitationModel chat={chat} models={subagents?.models} />
        </div>
      </PreviewCardContent>
    </PreviewCard>
  );
}

const citeAgent: AgentCitation = (citation) => <AgentCitationLink {...citation} />;

/**
 * Gives a chat's transcript its agents, and draws the `agent:` links of its replies as them.
 */
export function AgentsScope({
  value,
  children,
}: {
  readonly value: Subagents;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <SubagentsContext value={value}>
      <AgentCitationContext value={citeAgent}>{children}</AgentCitationContext>
    </SubagentsContext>
  );
}
