import { Button } from "@nyte-ai/ui/button";
import { useCopyConfirmation } from "@nyte-ai/ui/use-copy-confirmation";
import { useRef } from "react";
import type { ComponentProps } from "react";

/**
 * A code block in MDX, with an optional title bar and a button that copies
 * the code. Screen readers hear whether the copy worked. Fumadocs adds a
 * language `icon` to each block, which the frame drops.
 */
export function CodeFrame({
  title,
  icon: _icon,
  children,
  className,
  ...props
}: ComponentProps<"pre"> & { title?: string; icon?: unknown }) {
  const body = useRef<HTMLPreElement>(null);
  const { status, copy } = useCopyConfirmation();

  return (
    <figure className="doc-code">
      {title ? (
        <div className="doc-code-head">
          <span className="doc-code-title">{title}</span>
        </div>
      ) : null}
      <div className="doc-code-body">
        <pre ref={body} className={className} {...props}>
          {children}
        </pre>
        <span className="doc-code-copy">
          <Button
            iconOnly
            pill
            icon={status === "copied" ? "checkmark" : "copy"}
            aria-label={status === "copied" ? "Copied" : "Copy code"}
            onClick={() => copy(body.current?.textContent ?? "")}
          />
        </span>
        <p
          role="status"
          className={status === "failed" ? "px-4 py-3 text-sm text-muted-foreground" : "sr-only"}
        >
          {status === "failed"
            ? "Couldn’t copy code. Select the code and copy it manually."
            : status === "copied"
              ? "Code copied."
              : ""}
        </p>
      </div>
    </figure>
  );
}
