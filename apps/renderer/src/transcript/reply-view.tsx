import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import type { IdEntry } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { media, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { motion, role } from "@nyte-ai/ui/styles/vars.stylex";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { useCopyConfirmation } from "../components/copy-confirmation.ts";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { Prose } from "../markdown/prose.tsx";
import { conversation } from "../theme/schema.stylex.ts";
import { replyAge, workedFor } from "./presentation.ts";
import { stepGroupStyles } from "./step-group.stylex.ts";
import { useTranscriptScope } from "./transcript-context.tsx";
import { turnStyles } from "./turn.stylex.ts";

const replyStyles = create({
  reply: {
    display: "flex",
    flexDirection: "column",
    gap: conversation.rowGap,
    minWidth: 0,
    "--_reply-time-opacity": {
      default: 0,
      ":hover": { [media.hover]: 1 },
      ":focus-within": 1,
    },
  },
  latest: { "--_reply-time-opacity": 1 },
  actions: { display: "flex", alignItems: "center", gap: space.s1 },
  time: {
    color: role.contentTertiary,
    opacity: "var(--_reply-time-opacity)",
    transitionProperty: "opacity",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
});

const SENT_AT = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export interface ReplyViewProps {
  readonly markdown: string;
  readonly streaming?: boolean;
  readonly ended?: boolean;
  readonly latest?: boolean;
  readonly at?: number;
  readonly workedMs?: number;
  readonly entryId?: IdEntry;
  readonly clipped?: boolean;
  readonly expanding?: boolean;
  readonly onExpand?: () => void;
}

export function ReplyView({
  markdown,
  streaming = false,
  ended = !streaming,
  latest = false,
  at,
  workedMs,
  entryId,
  clipped = false,
  expanding = false,
  onExpand,
}: ReplyViewProps): ReactElement | null {
  if (markdown.trim() === "" && !streaming) return null;

  const worked = ended && workedMs !== undefined && workedMs >= 1000 ? workedFor(workedMs) : undefined;

  return (
    <div data-testid="turn-answer" {...props(replyStyles.reply, ended && latest && replyStyles.latest)}>
      {worked !== undefined && <span {...props(stepGroupStyles.status)}>{worked}</span>}
      <Prose markdown={markdown} streaming={streaming} />
      {clipped && onExpand !== undefined && (
        <Button
          variant="ghost"
          size="xs"
          loading={expanding}
          xstyle={turnStyles.clippedAction}
          onClick={onExpand}
        >
          Show Full Reply
        </Button>
      )}
      {ended && (
        <ReplyActions markdown={markdown} at={at} worked={worked} entryId={entryId} />
      )}
    </div>
  );
}

function ReplyActions({
  markdown,
  at,
  worked,
  entryId,
}: {
  readonly markdown: string;
  readonly at: number | undefined;
  readonly worked: string | undefined;
  readonly entryId: IdEntry | undefined;
}): ReactElement {
  const scope = useTranscriptScope();
  const confirmation = useCopyConfirmation();
  const now = useNowMinute();
  const sent = at === undefined ? undefined : new Date(at);
  const full = sent === undefined ? undefined : SENT_AT.format(sent);

  return (
    <div {...props(text.sm, replyStyles.actions)}>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              icon={confirmation.copied ? "checkmark" : "copy"}
              data-copied={confirmation.copied || undefined}
              aria-label="Copy reply"
              onClick={() => confirmation.copy(markdown)}
            />
          }
        />
        <TooltipContent>{confirmation.copied ? "Copied" : "Copy reply"}</TooltipContent>
      </Tooltip>
      {scope?.onFork !== undefined && entryId !== undefined && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="xs"
                iconOnly
                icon="fork"
                aria-label="Fork chat from here"
                onClick={() => void scope.onFork?.(entryId)}
              />
            }
          />
          <TooltipContent>Fork chat from here</TooltipContent>
        </Tooltip>
      )}
      {sent !== undefined && full !== undefined && at !== undefined && (
        <Tooltip>
          <TooltipTrigger
            render={
              <time dateTime={sent.toISOString()} {...props(replyStyles.time)}>
                <span aria-hidden="true">{replyAge(at, now)}</span>
                <span {...props(srOnly)}>Message sent {full}</span>
              </time>
            }
          />
          <TooltipContent>
            {full}
            {worked !== undefined && (
              <>
                <br />
                {worked}
              </>
            )}
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}
