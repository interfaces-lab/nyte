import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import type { GitActionResult } from "@nyte-ai/sdk/view";
import { Button, ButtonLink } from "@nyte-ai/ui/button";
import { gap, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";

const styles = create({
  result: { display: "flex", alignItems: "flex-start", gap: space.s1_5 },
  words: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    gap: gap.text,
    minWidth: 0,
    color: role.contentSecondary,
    overflowWrap: "anywhere",
    textWrap: "pretty",
  },
  trust: { paddingBlockStart: space.s1 },
  failed: { color: role.contentAccent },
  detail: {
    maxHeight: "10lh",
    overflowY: "auto",
    color: role.contentSecondary,
    whiteSpace: "pre-wrap",
    userSelect: "text",
  },
});

export function gitResultShows(result: GitActionResult | undefined): result is GitActionResult {
  return result !== undefined && (result.tone === "error" || result.text.trim() !== "");
}

/** What a commit, push or other change to the repository came to, with git's own lines as it wrote them. */
export function GitResult({
  result,
  onDismiss,
  onOpenLink,
  onTrustAndCommit,
}: {
  readonly result: GitActionResult;
  readonly onDismiss?: () => void;
  readonly onOpenLink?: (url: string) => void;
  readonly onTrustAndCommit?: () => void;
}): ReactElement {
  const { tone, detail, url } = result;

  return (
    <div role={tone === "error" ? "alert" : "status"} {...props(text.sm, styles.result)}>
      <div {...props(styles.words)}>
        <span {...props(tone === "error" && [intent.danger, styles.failed])}>
          {result.text.trim()}
        </span>
        {detail !== undefined && detail !== "" && (
          <div tabIndex={0} role="group" aria-label="Details" {...props(text.xs, styles.detail)}>
            {detail}
          </div>
        )}
        {onTrustAndCommit !== undefined && (
          <span {...props(styles.trust)}>
            <Button size="sm" variant="outline" onClick={onTrustAndCommit}>
              Trust and Commit
            </Button>
          </span>
        )}
        {url !== undefined && (
          <span>
            <ButtonLink
              href={url}
              target="_blank"
              rel="noreferrer"
              variant="ghost"
              onClick={(event) => {
                if (onOpenLink === undefined) return;
                event.preventDefault();
                onOpenLink(url);
              }}
            >
              {url}
            </ButtonLink>
          </span>
        )}
      </div>
      {onDismiss !== undefined && (
        <Button
          iconOnly
          icon="x"
          size="sm"
          variant="ghost"
          aria-label="Dismiss"
          onClick={onDismiss}
        />
      )}
    </div>
  );
}
