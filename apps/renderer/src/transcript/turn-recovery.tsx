import { useState } from "react";
import type { ReactElement } from "react";
import { Button } from "@nyte-ai/ui/button";
import type { Recovery } from "./presentation.ts";
import { useTranscriptScope } from "./transcript-context.tsx";

export function RecoveryAction({ recovery }: { readonly recovery: Recovery }): ReactElement | null {
  const scope = useTranscriptScope();

  switch (recovery) {
    case "compact":
      return scope?.onCompact !== undefined ? <CompactButton onCompact={scope.onCompact} /> : null;
    case "sign-in":
      return scope?.onOpenSettings !== undefined ? (
        <Button variant="ghost" onClick={() => scope.onOpenSettings?.("providers")}>
          Sign In Again
        </Button>
      ) : null;
    case "switch-model":
      return scope?.onSwitchModel !== undefined ? (
        <Button variant="ghost" onClick={() => scope.onSwitchModel?.()}>
          Switch Model
        </Button>
      ) : null;
    default: {
      const _exhaustive: never = recovery;

      return _exhaustive;
    }
  }
}

function CompactButton({
  onCompact,
}: {
  readonly onCompact: () => Promise<void>;
}): ReactElement {
  const [compacting, setCompacting] = useState(false);

  const compact = async (): Promise<void> => {
    setCompacting(true);

    try {
      await onCompact();
    } catch {
      setCompacting(false);

      return;
    }

    setCompacting(false);
  };

  return (
    <Button variant="ghost" loading={compacting} onClick={() => void compact()}>
      Compact Chat
    </Button>
  );
}
