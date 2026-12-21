import { Button } from "@nyte-ai/ui/button";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import type { MentionFile } from "../feeds/use-folder-files.ts";
import { mayHoldIslands, replyAge, replySegments, workedFor } from "@nyte-ai/sdk/view";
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
  /** The text parts `markdown` joins, whose `ui` islands draw in place. */
  readonly parts?: readonly TextPart[];
  readonly streaming: boolean;
  /** It is the answer of a turn that ended, so it says how long the turn worked and has actions. */
  readonly ended: boolean;
  readonly latest: boolean;
  readonly atMs?: number;
  readonly workedMs?: number;
  /** Reads the reply whole for Copy, when `markdown` can be cut short. */
  readonly readWhole?: () => Promise<string>;
  readonly cwd?: string;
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
                else void readWhole().then(confirmation.copy, () => undefined);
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

function IslandProse({
  parts,
  streaming,
  files,
  onOpenFile,
  onOpenUrl,
}: Pick<MarkdownAnswerProps, "streaming" | "files" | "onOpenFile" | "onOpenUrl"> & {
  readonly parts: readonly TextPart[];
}): ReactElement {
  const segments = replySegments(parts);

  return (
    <>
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
    </>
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

  return (
    <div
      data-testid="turn-answer"
      {...props(answerStyles.root, ended && latest && answerStyles.latest)}
    >
      {worked !== undefined && <span {...props(answerStyles.worked)}>{worked}</span>}
      {parts === undefined || !mayHoldIslands(markdown) ? (
        <Prose
          markdown={markdown}
          streaming={streaming}
          files={files}
          onOpenFile={onOpenFile}
          onOpenUrl={onOpenUrl}
        />
      ) : (
        <IslandProse
          parts={parts}
          streaming={streaming}
          files={files}
          onOpenFile={onOpenFile}
          onOpenUrl={onOpenUrl}
        />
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
