import { useChatStructure } from "../chat/active-chat.tsx";
import { ApprovalCard } from "./approval-card.tsx";
import { useChatAsks } from "./chat-asks.tsx";
import { QuestionCard } from "./question-card.tsx";
import { SecretCard } from "./secret-card.tsx";

export function AskCards() {
  const asks = useChatAsks();
  const composed = useChatStructure().parent === undefined;
  const { approval, secret, dock } = asks;

  if (approval === undefined && secret === undefined && dock === undefined) return null;

  return (
    <>
      {approval === undefined ? null : (
        <ApprovalCard
          key={approval.id}
          record={approval}
          origin={asks.origin(approval)}
          away={asks.away}
          onAct={asks.act}
        />
      )}
      {secret === undefined ? null : (
        <SecretCard
          key={secret.id}
          record={secret}
          origin={asks.origin(secret)}
          away={asks.away}
          onAct={asks.act}
        />
      )}
      {dock === undefined ? null : (
        <QuestionCard
          key={dock.record.id}
          dock={dock}
          origin={asks.origin(dock.record)}
          typedInCard={!composed}
          away={asks.away}
        />
      )}
    </>
  );
}

export function useAsking(): boolean {
  const { approval, secret, dock } = useChatAsks();

  return approval !== undefined || secret !== undefined || dock !== undefined;
}
