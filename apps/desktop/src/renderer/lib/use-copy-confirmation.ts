import { toast } from "@nyte-ai/ui/toast";
import { useRef, useState } from "react";
import { errorMessage } from "../../shared/error-message.ts";

const COPIED_MS = 2000;

export function useCopyConfirmation(): {
  readonly copied: boolean;
  readonly copy: (text: string) => void;
} {
  const [copied, setCopied] = useState(false);
  const reset = useRef<ReturnType<typeof setTimeout>>(undefined);

  const copy = (text: string): void => {
    if (copied) return;
    void navigator.clipboard.writeText(text).then(
      () => {
        clearTimeout(reset.current);
        setCopied(true);
        reset.current = setTimeout(() => setCopied(false), COPIED_MS);
      },
      (cause: unknown) =>
        toast.add({
          type: "error",
          title: "Couldn't copy",
          description: errorMessage(cause),
        }),
    );
  };

  return { copied, copy };
}
