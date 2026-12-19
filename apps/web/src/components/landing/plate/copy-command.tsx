import { Button } from "@nyte-ai/ui/button";
import { useCopyConfirmation } from "@nyte-ai/ui/use-copy-confirmation";

/**
 * A shell command after a `$` prompt, with a button that copies it. When the
 * copy fails, it asks the reader to copy the command by hand.
 */
export function CopyCommand({ command }: { command: string }) {
  const { status, copy } = useCopyConfirmation();

  return (
    <div className="flex h-10 max-w-full items-center gap-3 rounded-xl bg-muted pr-1 pl-4 font-mono text-fine">
      <span aria-hidden="true" className="text-tertiary-foreground select-none">
        $
      </span>
      <code className="min-w-0 truncate">{command}</code>
      <span
        role="status"
        className={status === "failed" ? "shrink-0 font-sans text-xs text-foreground" : "sr-only"}
      >
        {status === "copied" ? "Copied" : status === "failed" ? "Copy manually" : null}
      </span>
      <Button
        iconOnly
        icon={status === "copied" ? "checkmark" : "copy"}
        aria-label="Copy command"
        onClick={() => copy(command)}
      />
    </div>
  );
}
