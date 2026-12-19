import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { toast } from "@nyte-ai/ui/toast";
import { Button } from "@nyte-ai/ui/button";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";

export function CopyButton({
  label,
  value,
  text = "Copy",
  pill = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly text?: string;
  /** Fully rounded ends, beside other pill buttons. */
  readonly pill?: boolean;
}): ReactElement {
  const [copied, setCopied] = useState(false);

  return (
    <>
      <Button
        variant="outline"
        pill={pill}
        icon={copied ? "checkmark" : "copy"}
        onClick={() => {
          void navigator.clipboard.writeText(value).then(
            () => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            },
            () => {
              setCopied(false);
              toast.add({
                type: "error",
                title: `Couldn't copy the ${label.toLocaleLowerCase()}. Select it and copy it yourself.`,
              });
            },
          );
        }}
      >
        {copied ? "Copied" : text}
      </Button>
      <span role="status" {...props(srOnly)}>
        {copied ? `${label} copied` : ""}
      </span>
    </>
  );
}
