import { Button } from "@nyte-ai/ui/button";
import { toast } from "@nyte-ai/ui/toast";
import { use, useState } from "react";
import type { ReactElement } from "react";
import { ChatModelChip } from "../models/chat-model-chip.tsx";
import { ManageProviders } from "../models/picker.tsx";
import type { Recovery } from "@nyte-ai/sdk/view";
import { useTranscriptScope } from "./transcript-context.ts";
import type { TranscriptRecovery } from "./transcript-context.ts";
import { errorMessage } from "../../shared/error-message.ts";

export function RecoveryAction({ recovery }: { readonly recovery: Recovery }): ReactElement | null {
  const scope = useTranscriptScope()?.recovery;
  const openProviders = use(ManageProviders);

  if (scope === undefined) return null;

  switch (recovery) {
    case "compact":
      return <CompactButton compact={scope.compact} />;
    case "sign-in":
      return openProviders === undefined ? null : (
        <Button variant="ghost" onClick={openProviders}>
          Sign In Again
        </Button>
      );
    case "switch-model":
      return <ChatModelChip {...scope.model} />;
    default: {
      const _exhaustive: never = recovery;

      return _exhaustive;
    }
  }
}

function CompactButton({
  compact: compactChat,
}: {
  readonly compact: TranscriptRecovery["compact"];
}): ReactElement {
  const [compacting, setCompacting] = useState(false);

  const compact = async (): Promise<void> => {
    setCompacting(true);

    try {
      await compactChat();
    } catch (cause: unknown) {
      toast.add({
        type: "error",
        title: "Couldn't compact the chat",
        description: errorMessage(cause),
      });
    }

    setCompacting(false);
  };

  return (
    <Button variant="ghost" loading={compacting} onClick={() => void compact()}>
      Compact Chat
    </Button>
  );
}
