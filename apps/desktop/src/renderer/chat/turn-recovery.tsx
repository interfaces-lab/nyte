import { Button } from "@nyte-ai/ui/button";
import { toast } from "@nyte-ai/ui/toast";
import { use, useState } from "react";
import type { ReactElement } from "react";
import { ChatModelChip } from "../models/chat-model-chip.tsx";
import { ManageProviders } from "../models/picker.tsx";
import type { Recovery } from "@nyte-ai/sdk/view";
import { useTranscriptScope } from "./transcript-context.ts";
import { errorMessage } from "../../shared/error-message.ts";

export function RecoveryAction({ recovery }: { readonly recovery: Recovery }): ReactElement | null {
  const scope = useTranscriptScope()?.recovery;
  const openProviders = use(ManageProviders);

  if (scope === undefined) return null;

  switch (recovery) {
    case "compact":
      return (
        <WorkButton label="Compact Chat" failed="Couldn't compact the chat" work={scope.compact} />
      );
    case "sign-in":
      return openProviders === undefined ? null : (
        <Button variant="ghost" onClick={openProviders}>
          Sign In Again
        </Button>
      );
    case "switch-model":
      return <ChatModelChip {...scope.model} />;
    case "new-chat":
      return scope.newChat === undefined ? null : (
        <Button variant="ghost" onClick={scope.newChat}>
          New Chat
        </Button>
      );
    default: {
      const _exhaustive: never = recovery;

      return _exhaustive;
    }
  }
}

export function RetryButton({ go }: { readonly go: () => Promise<void> }): ReactElement {
  return <WorkButton label="Try Again" failed="Couldn't try again" work={go} />;
}

function WorkButton({
  label,
  failed,
  work,
}: {
  readonly label: string;
  readonly failed: string;
  readonly work: () => Promise<void>;
}): ReactElement {
  const [working, setWorking] = useState(false);

  const press = async (): Promise<void> => {
    setWorking(true);

    try {
      await work();
    } catch (cause: unknown) {
      toast.add({ type: "error", title: failed, description: errorMessage(cause) });
    }

    setWorking(false);
  };

  return (
    <Button variant="ghost" loading={working} onClick={() => void press()}>
      {label}
    </Button>
  );
}
