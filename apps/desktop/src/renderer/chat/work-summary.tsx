import type { ChatsStep, ChatsToolKind, ChatsTurn } from "@nyte-ai/sdk/server";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import { useId, useState } from "react";
import type { ReactElement } from "react";
import { ChangeStats } from "../shared/change-stats.tsx";
import { workSummaryStyles } from "./work-summary.stylex.ts";
import { formatDuration } from "../lib/format.ts";

interface SummaryLine {
  readonly verb: string;
  readonly detail?: string;
}

const TOOL_VERBS: Readonly<Record<ChatsToolKind, string>> = {
  read: "Read",
  list: "Listed",
  search: "Searched",
  edit: "Edited",
  shell: "Ran",
  fetch: "Fetched",
  browse: "Browsed",
  render: "Rendered",
  ask: "Asked",
  delegate: "Delegated",
  other: "Ran",
};

function pluralize(count: number, noun: string): string {
  return `${String(count)} ${count === 1 ? noun : `${noun}s`}`;
}

function buildSummaryLine(
  turn: ChatsTurn,
  running: boolean,
  steps: readonly ChatsStep[] | undefined,
  durationMs: number | undefined,
): SummaryLine {
  const calls = turn.work.calls ?? 0;
  const failed = turn.work.failed ?? 0;
  const last = turn.work.last?.trim();

  if (running) {
    return {
      verb: calls > 0 ? "Working" : "Thinking",
      detail:
        last !== undefined && last.length > 0
          ? last
          : calls > 0
            ? pluralize(calls, "call")
            : undefined,
    };
  }

  const toolSteps = steps?.filter((step) => step.kind === "tool") ?? [];
  if (toolSteps.length === 1) {
    const [only] = toolSteps;
    if (only !== undefined && (only.tool?.kind === "shell" || only.name === "shell")) {
      const label = only.label?.trim() || only.tool?.title?.trim();
      if (label !== undefined && label.length > 0) {
        return { verb: "Ran", detail: label };
      }
    }
  }

  if (calls === 0 && toolSteps.length === 0) {
    return {
      verb: "Thought",
      detail:
        durationMs !== undefined && durationMs >= 500 ? formatDuration(durationMs) : undefined,
    };
  }

  const totalCalls = calls > 0 ? calls : toolSteps.length;
  const succeeded = Math.max(0, totalCalls - failed);
  if (failed > 0 && succeeded === 0) {
    return { verb: `${pluralize(failed, "call")} failed` };
  }
  if (failed > 0) {
    return { verb: `${pluralize(succeeded, "tool")} succeeded, ${String(failed)} failed` };
  }

  return {
    verb: "Ran",
    detail: last !== undefined && last.length > 0 ? last : pluralize(totalCalls, "tool"),
  };
}

function StepRow({ step }: { readonly step: ChatsStep }): ReactElement | null {
  switch (step.kind) {
    case "thinking":
      return <li {...props(workSummaryStyles.stepThinking)}>{step.text?.trim()}</li>;
    case "compaction":
      return (
        <li {...props(workSummaryStyles.stepRow)}>
          <span {...props(workSummaryStyles.stepVerb)}>Summarized chat context</span>
        </li>
      );
    case "text":
      return null;
    case "tool": {
      const verb = step.tool !== undefined ? TOOL_VERBS[step.tool.kind] : "Ran";
      const detail = step.label ?? step.tool?.title ?? step.name;
      const added = (step.edits ?? []).reduce((sum, edit) => sum + edit.added, 0);
      const removed = (step.edits ?? []).reduce((sum, edit) => sum + edit.removed, 0);
      const outcomeLabel =
        step.outcome === "error" ? "Failed" : step.outcome === "stopped" ? "Stopped" : undefined;

      return (
        <li {...props(workSummaryStyles.stepRow)}>
          <span {...props(workSummaryStyles.stepVerb)}>{verb}</span>
          {detail !== undefined && detail !== "" && (
            <span {...props(truncate, workSummaryStyles.stepDetail)}>{detail}</span>
          )}
          <ChangeStats added={added} removed={removed} />
          {outcomeLabel !== undefined && (
            <span
              {...props(step.outcome === "error" && intent.danger, workSummaryStyles.stepOutcome)}
            >
              · {outcomeLabel}
            </span>
          )}
        </li>
      );
    }
    default: {
      const _exhaustive: never = step.kind;
      return _exhaustive;
    }
  }
}

export interface WorkSummaryProps {
  readonly turn: ChatsTurn;
  readonly running: boolean;
  readonly steps?: readonly ChatsStep[];
  readonly durationMs?: number;
  readonly onExpand?: () => void;
}

export function WorkSummary({
  turn,
  running,
  steps,
  durationMs,
  onExpand,
}: WorkSummaryProps): ReactElement {
  const [openOverride, setOpenOverride] = useState<boolean | undefined>(undefined);
  const panelId = useId();
  const line = buildSummaryLine(turn, running, steps, durationMs);
  const lineText = line.detail === undefined ? line.verb : `${line.verb} ${line.detail}`;
  const open = openOverride ?? running;
  const visibleSteps = (steps ?? []).filter(
    (step) =>
      step.kind === "tool" ||
      step.kind === "compaction" ||
      (step.kind === "thinking" && (step.text?.trim() ?? "") !== ""),
  );

  const handleOpenChange = (next: boolean): void => {
    setOpenOverride(next);
    if (next) onExpand?.();
  };

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={handleOpenChange}
      aria-busy={running || undefined}
      xstyle={workSummaryStyles.root}
    >
      <Collapsible.Trigger
        variant="plain"
        aria-controls={open && visibleSteps.length > 0 ? panelId : undefined}
        xstyle={[workSummaryStyles.toggle, focus.ring]}
      >
        <span {...props(truncate, workSummaryStyles.label)}>
          {running ? (
            <>
              <span {...props(workSummaryStyles.shimmer)}>{line.verb}</span>
              {line.detail !== undefined && ` ${line.detail}`}
            </>
          ) : (
            lineText
          )}
        </span>
        <Collapsible.Chevron
          xstyle={[workSummaryStyles.chevron, running && workSummaryStyles.chevronVisible]}
        />
      </Collapsible.Trigger>
      {open && visibleSteps.length > 0 && (
        <Collapsible.Panel id={panelId} animated={false}>
          <ul {...props(workSummaryStyles.stepList)}>
            {visibleSteps.map((step) => (
              <StepRow key={step.key} step={step} />
            ))}
          </ul>
        </Collapsible.Panel>
      )}
    </Collapsible.Root>
  );
}
