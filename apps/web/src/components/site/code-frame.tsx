import { Button } from "@nyte-ai/ui/button";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useRef, useState } from "react";
import type { ComponentProps } from "react";

function LabelIcon({ label }: { label: string }) {
  if (!/\.[a-z0-9]+$/i.test(label) || /^[A-Z][a-z]+\.js$/.test(label)) return null;

  return <FileTypeIcon path={label} />;
}

export function CodeFrame({
  title,
  icon: _icon,
  children,
  className,
  ...props
}: ComponentProps<"pre"> & { title?: string; icon?: unknown }) {
  const body = useRef<HTMLPreElement>(null);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "error">("idle");
  const reset = useRef<ReturnType<typeof setTimeout>>(undefined);

  useMountEffect(() => () => clearTimeout(reset.current));

  const copy = async () => {
    clearTimeout(reset.current);
    try {
      await navigator.clipboard.writeText(body.current?.textContent ?? "");
      setCopyStatus("copied");
      reset.current = setTimeout(() => setCopyStatus("idle"), 1300);
    } catch {
      setCopyStatus("error");
    }
  };

  return (
    <figure className="doc-code">
      {title ? (
        <div className="doc-code-head">
          <span className="doc-code-title">
            <LabelIcon label={title} />
            {title}
          </span>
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
            icon={copyStatus === "copied" ? "checkmark" : "copy"}
            aria-label={copyStatus === "copied" ? "Copied" : "Copy code"}
            onClick={() => void copy()}
          />
        </span>
        <p
          role="status"
          className={copyStatus === "error" ? "px-4 py-3 text-sm text-muted-foreground" : "sr-only"}
        >
          {copyStatus === "error"
            ? "Couldn’t copy code. Select the code and copy it manually."
            : copyStatus === "copied"
              ? "Code copied."
              : ""}
        </p>
      </div>
    </figure>
  );
}
