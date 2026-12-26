import { Button } from "@nyte-ai/ui/button";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { toast } from "@nyte-ai/ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import type { MentionFile } from "../lib/use-folder-files.ts";
import { replyAge, replySegments, workedFor } from "@nyte-ai/sdk/view";
import type { TextPart } from "@nyte-ai/sdk/view";
import { ReplyIsland } from "../canvas/reply-island.tsx";
import { useCopyConfirmation } from "../lib/use-copy-confirmation.ts";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { Prose } from "../shared/prose.tsx";
import type { ProseFileTarget } from "../shared/prose.tsx";
import { answerStyles } from "./markdown-answer.stylex.ts";

const SENT_AT = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export interface MarkdownAnswerProps {
  readonly markdown: string;
  readonly parts: readonly TextPart[];
  readonly streaming: boolean;
  readonly ended: boolean;
  readonly latest: boolean;
  readonly atMs?: number;
  readonly workedMs?: number;
  readonly readWhole?: () => Promise<string>;
  readonly files?: readonly MentionFile[];
  readonly onFork?: () => void;
  readonly onOpenFile?: (target: ProseFileTarget) => void;
  readonly onOpenUrl?: (url: string) => void;
}

function AnswerActions({
  markdown,
  readWhole,
  atMs,
  worked,
  onFork,
}: {
  readonly markdown: string;
  readonly readWhole: (() => Promise<string>) | undefined;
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
              onClick={() => {
                if (readWhole === undefined) confirmation.copy(markdown);
                else {
                  void readWhole().then(confirmation.copy, (cause: unknown) =>
                    toast.add({
                      type: "error",
                      title: "Couldn't copy the reply",
                      description: errorMessage(cause),
                    }),
                  );
                }
              }}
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
  parts,
  streaming,
  ended,
  latest,
  atMs,
  workedMs,
  readWhole,
  files,
  onFork,
  onOpenFile,
  onOpenUrl,
}: MarkdownAnswerProps): ReactElement | null {
  if (markdown.trim() === "" && !streaming) return null;

  const worked = ended && workedMs !== undefined ? workedFor(workedMs) : undefined;
  const segments = replySegments(parts);

  return (
    <div
      data-testid="turn-answer"
      {...props(answerStyles.root, ended && latest && answerStyles.latest)}
    >
      {worked !== undefined && <span {...props(answerStyles.worked)}>{worked}</span>}
      {segments.map((segment, index) =>
        segment.kind === "island" ? (
          <ReplyIsland key={segment.key} island={segment} />
        ) : (
          <Prose
            key={`text:${String(index)}`}
            markdown={segment.markdown}
            streaming={streaming && index === segments.length - 1}
            files={files}
            onOpenFile={onOpenFile}
            onOpenUrl={onOpenUrl}
          />
        ),
      )}
      {ended && (
        <AnswerActions
          markdown={markdown}
          readWhole={readWhole}
          atMs={atMs}
          worked={worked}
          onFork={onFork}
        />
      )}
    </div>
  );
}
