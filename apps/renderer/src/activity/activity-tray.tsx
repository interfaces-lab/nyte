import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import type { ActivityKind, ActivityRecord, ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import type { IconName } from "@nyte-ai/ui/icon";
import { activityStyles } from "./activity.stylex.ts";
import { AgentsTray, childTitle, subagentTasks } from "./agents.tsx";
import { ApprovalTray } from "./approval-tray.tsx";
import type { ActivityActInput, ActivityOrigin } from "./approval-tray.tsx";
import { QuestionTray } from "./questions.tsx";
import { useQuestionDock } from "./questions-state.ts";
import { SecretTray } from "./secrets.tsx";

export interface ActivityTrayProps {
  readonly records: readonly ActivityRecord[];
  readonly chatId: IdChat | undefined;
  readonly chats?: readonly ChatsRow[];
  readonly viewport?: HTMLElement | null;
  readonly disabled?: boolean;
  readonly composerInput?: boolean;
  readonly onAct: (input: ActivityActInput) => Promise<void>;
  readonly onSelectChat?: (chatId: IdChat) => void;
  readonly onStopChat?: (chatId: IdChat) => Promise<void>;
}

export interface ActivityKindBadge {
  readonly icon: IconName;
  readonly label: string;
}

export function blockedActivities(
  records: readonly ActivityRecord[],
  chatId: IdChat | undefined,
  childChatIds?: ReadonlySet<IdChat>,
): readonly ActivityRecord[] {
  return records.filter(
    (record) =>
      record.state === "blocked" &&
      (record.chat === undefined ||
        record.chat === chatId ||
        (childChatIds !== undefined && childChatIds.has(record.chat))),
  );
}

export function activityKindBadge(kind: ActivityKind | undefined): ActivityKindBadge {
  switch (kind) {
    case "permission":
      return { icon: "shield", label: "Permission" };
    case "question":
      return { icon: "bubble-question", label: "Question" };
    case "auth":
      return { icon: "key", label: "Auth" };
    case "secret":
      return { icon: "lock", label: "Secret" };
    case undefined:
      return { icon: "warning", label: "Action needed" };
    default: {
      const _exhaustive: never = kind;

      return _exhaustive;
    }
  }
}

export function ActivityTray({
  records,
  chatId,
  chats,
  viewport = null,
  disabled = false,
  composerInput = false,
  onAct,
  onSelectChat,
  onStopChat,
}: ActivityTrayProps): ReactElement | null {
  const blockedChatIds = new Set<IdChat>();

  for (const record of records) {
    if (record.state === "blocked" && record.chat !== undefined) blockedChatIds.add(record.chat);
  }

  const agents =
    chats !== undefined && chatId !== undefined
      ? subagentTasks(chats, chatId, blockedChatIds)
      : [];
  const childChatIds = agents.length > 0 ? new Set(agents.map((agent) => agent.id)) : undefined;
  const visible = blockedActivities(records, chatId, childChatIds);

  const resolveOrigin = (recordChatId: IdChat | undefined): ActivityOrigin | undefined => {
    if (recordChatId === undefined || recordChatId === chatId || chats === undefined) {
      return undefined;
    }
    const row = chats.find((candidate) => candidate.id === recordChatId);

    return row === undefined ? undefined : { id: row.id, title: childTitle(row) };
  };

  const currentApproval = visible.find(
    (record) => record.kind === "permission" || record.kind === "auth" || record.kind === undefined,
  );
  const currentSecret = visible.find((record) => record.kind === "secret");
  const questionRecords = visible.filter((record) => record.kind === "question");
  const questionDock = useQuestionDock({
    records: questionRecords,
    resolveOrigin,
    onAct,
  });

  const showAgents =
    agents.length > 0 && onSelectChat !== undefined && onStopChat !== undefined;

  if (
    currentApproval === undefined &&
    currentSecret === undefined &&
    questionDock === undefined &&
    !showAgents
  ) {
    return null;
  }

  return (
    <section
      aria-label="Blocked activities"
      data-testid="activity-tray"
      {...props(activityStyles.tray)}
    >
      {currentApproval !== undefined && (
        <ApprovalTray
          record={currentApproval}
          origin={resolveOrigin(currentApproval.chat)}
          disabled={disabled}
          viewport={viewport}
          onAct={onAct}
        />
      )}
      {currentSecret !== undefined && (
        <SecretTray
          record={currentSecret}
          origin={resolveOrigin(currentSecret.chat)}
          disabled={disabled}
          viewport={viewport}
          onAct={onAct}
        />
      )}
      {questionDock !== undefined && (
        <QuestionTray
          dock={questionDock}
          disabled={disabled}
          composerInput={composerInput}
          viewport={viewport}
          onSelectChat={onSelectChat}
        />
      )}
      {showAgents && (
        <div {...props(activityStyles.pills)}>
          <AgentsTray
            parentChatId={chatId}
            agents={agents}
            blockedChatIds={blockedChatIds}
            viewport={viewport}
            onSelectChat={onSelectChat}
            onStopChat={onStopChat}
          />
        </div>
      )}
    </section>
  );
}
