import { Button } from "@nyte-ai/ui/button";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import type { MentionFile } from "../feeds/use-folder-files.ts";
import { formatDuration, replyAge } from "@nyte-ai/sdk/view";
import { useCopyConfirmation } from "../lib/use-copy-confirmation.ts";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { Prose } from "../shared/prose.tsx";
import type { ProseFileTarget } from "../shared/prose.tsx";
import { answerStyles } from "./markdown-answer.stylex.ts";

const SENT_AT = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export interface MarkdownAnswerProps {
  readonly markdown: string;
  readonly streaming: boolean;
  readonly latest: boolean;
  readonly atMs?: number;
  readonly workedMs?: number;
  readonly cwd?: string;
  readonly files?: readonly MentionFile[];
  readonly onFork?: () => void;
  readonly onOpenFile?: (target: ProseFileTarget) => void;
  readonly onOpenUrl?: (url: string) => void;
}

function AnswerActions({
  markdown,
  atMs,
  worked,
  onFork,
}: {
  readonly markdown: string;
  readonly atMs: number | undefined;
  readonly worked: string | undefined;
  readonly onFork: (() => void) | undefined;
}): ReactElement {
  const confirmation = useCopyConfirmation();
  const now = useNowMinute();

  return (
    <div {...props(text.sm, answerStyles.actions)}>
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
      {onFork !== undefined && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="xs"
                iconOnly
                icon="fork"
                aria-label="Fork chat from here"
                onClick={onFork}
              />
            }
          />
          <TooltipContent>Fork chat from here</TooltipContent>
        </Tooltip>
      )}
      {atMs !== undefined && (
        <Tooltip>
          <TooltipTrigger
            render={
              <time dateTime={new Date(atMs).toISOString()} {...props(answerStyles.time)}>
                <span aria-hidden="true">{replyAge(atMs, now)}</span>
                <span {...props(srOnly)}>Message sent {SENT_AT.format(atMs)}</span>
              </time>
            }
          />
          <TooltipContent>
            {SENT_AT.format(atMs)}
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

export function MarkdownAnswer({
  markdown,
  streaming,
  latest,
  atMs,
  workedMs,
  files,
  onFork,
  onOpenFile,
  onOpenUrl,
}: MarkdownAnswerProps): ReactElement | null {
  if (markdown.trim() === "" && !streaming) return null;

  const worked =
    !streaming && workedMs !== undefined && workedMs >= 1000
      ? `Worked for ${formatDuration(workedMs)}`
      : undefined;

  return (
    <div
      data-testid="turn-answer"
      {...props(
        answerStyles.root,
        streaming && answerStyles.streaming,
        !streaming && latest && answerStyles.latest,
      )}
    >
      {worked !== undefined && <span {...props(answerStyles.worked)}>{worked}</span>}
      <Prose
        markdown={markdown}
        streaming={streaming}
        files={files}
        onOpenFile={onOpenFile}
        onOpenUrl={onOpenUrl}
      />
      {!streaming && (
        <AnswerActions markdown={markdown} atMs={atMs} worked={worked} onFork={onFork} />
      )}
    </div>
  );
}
