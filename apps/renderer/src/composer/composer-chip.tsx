import { Button } from "@nyte-ai/ui/button";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { PreviewCard, PreviewCardContent, PreviewCardTrigger } from "@nyte-ai/ui/preview-card";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import { createContext, use } from "react";
import type { ReactElement } from "react";
import { referenceLabel, referenceTitle } from "../references/message-references.ts";
import type { ExcerptSource, MessageReference } from "../references/message-references.ts";
import { composerStyles } from "./composer.stylex.ts";

export type ReferenceOpener = (reference: MessageReference) => (() => void) | undefined;

export const ReferenceOpenerContext = createContext<ReferenceOpener | undefined>(undefined);

export function useReferenceOpener(): ReferenceOpener | undefined {
  return use(ReferenceOpenerContext);
}

const EXCERPT_ICONS = {
  diff: "diff",
  terminal: "console",
  browser: "code-brackets",
  chat: "bubble-question",
} as const satisfies Record<ExcerptSource["kind"], IconName>;

function referenceIcon(reference: MessageReference): IconName {
  switch (reference.kind) {
    case "file":
      return reference.file.kind;
    case "skill":
      return "skills";
    case "mention":
      return "more";
    case "clipboard":
      return "copy";
    case "excerpt":
      return EXCERPT_ICONS[reference.source.kind];
    default: {
      const exhaustive: never = reference;

      return exhaustive;
    }
  }
}

export function ComposerChipView({
  reference,
  onRemove,
}: {
  readonly reference: MessageReference;
  readonly onRemove?: () => void;
}): ReactElement {
  const label = referenceLabel(reference);
  const open = useReferenceOpener()?.(reference);

  const content = (
    <span {...props(composerStyles.mentionChipLabel)}>
      <span aria-hidden="true" {...props(composerStyles.mentionChipLeading)}>
        {reference.kind === "file" && reference.file.kind === "file" ? (
          <FileTypeIcon path={reference.file.path} />
        ) : (
          <Icon name={referenceIcon(reference)} size="xs" />
        )}
      </span>
      {label}
    </span>
  );

  const chip = (
    <span
      data-composer-chip={reference.kind}
      {...props(
        reference.kind === "skill" ? intent.warning : intent.primary,
        composerStyles.mentionChip,
        onRemove !== undefined && composerStyles.mentionChipRemovable,
      )}
    >
      {open === undefined ? (
        content
      ) : (
        <Button
          variant="link"
          onMouseDown={onRemove === undefined ? undefined : (event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation();
            open();
          }}
        >
          {content}
        </Button>
      )}
      {onRemove !== undefined && (
        <span {...props(composerStyles.mentionChipRemove)}>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="2xs"
                  iconOnly
                  icon="x"
                  xstyle={composerStyles.mentionChipRemoveButton}
                  aria-label={`Remove ${label}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={(event) => {
                    event.stopPropagation();
                    onRemove();
                  }}
                />
              }
            />
            <TooltipContent>{`Remove ${label}`}</TooltipContent>
          </Tooltip>
        </span>
      )}
    </span>
  );

  const title = referenceTitle(reference);

  if (reference.kind === "clipboard" || reference.kind === "excerpt") {
    return (
      <PreviewCard>
        <PreviewCardTrigger render={chip} />
        <PreviewCardContent side="top" aria-label={title} xstyle={composerStyles.clipboardPreview}>
          <div {...props(text.xs, composerStyles.clipboardText)}>
            {reference.kind === "clipboard" ? reference.body : reference.text}
          </div>
        </PreviewCardContent>
      </PreviewCard>
    );
  }

  return title === undefined ? (
    chip
  ) : (
    <Tooltip>
      <TooltipTrigger render={chip} />
      <TooltipContent side="top">{title}</TooltipContent>
    </Tooltip>
  );
}
