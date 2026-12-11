import { props } from "@stylexjs/stylex";
import { useId, useRef, useState } from "react";
import type { ReactElement } from "react";
import { flushSync } from "react-dom";
import { Button } from "@nyte-ai/ui/button";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { focus, srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { ChangeStats } from "../components/change-stats.tsx";
import { Prose } from "../markdown/prose.tsx";
import { activityStyles } from "./activity.stylex.ts";
import type { ToolCallDensity } from "./presentation.ts";
import type { StepEntry, StepItem } from "./step-entries.ts";
import { useStepGroupOpen } from "./step-group-open.ts";
import { nextPin, PINNED } from "./step-group-pin.ts";
import type { StepGroupPinEvent } from "./step-group-pin.ts";
import { stepGroupFacts } from "./step-group-presentation.ts";
import type { StepGroupFacts } from "./step-group-presentation.ts";
import { stepGroupStyles } from "./step-group.stylex.ts";
import { ThinkingLine, thoughtProse } from "./thinking-line.tsx";
import { BrowserCallsView } from "./tools/browser-call.tsx";
import { ToolCallView } from "./tools/tool-call.tsx";

const FOCUSABLE = "a[href], button, [tabindex]";

export function StepEntryView({
  entry,
  cwd,
  density,
  thinkingOnly,
  titled,
  live,
}: {
  readonly entry: StepEntry;
  readonly cwd: string | undefined;
  readonly density: ToolCallDensity;
  readonly thinkingOnly: boolean;
  readonly titled: boolean;
  readonly live: boolean;
}): ReactElement {
  switch (entry.kind) {
    case "tool":
      return (
        <ToolCallView tool={entry.tool} calls={entry.calls} cwd={cwd} density={density} />
      );
    case "browser":
      return <BrowserCallsView calls={entry.steps} />;
    case "thinking": {
      if (thinkingOnly) {
        const thought = thoughtProse(entry.markdown, entry.streaming, titled);

        return (
          <div {...props(stepGroupStyles.thinking)}>
            <span {...props(srOnly)}>Reasoning</span>
            <Prose markdown={thought.markdown} streaming={thought.streaming} />
          </div>
        );
      }

      return (
        <ThinkingLine
          text={entry.markdown}
          streaming={entry.streaming}
          live={live}
          thoughtKey={entry.key}
        />
      );
    }
  }
}

export function StepGroupView({
  items,
  cwd,
  added = 0,
  removed = 0,
  running = false,
  density = "compact",
  durationMs = 0,
  loading = false,
  onExpand,
}: {
  readonly items: readonly StepItem[];
  readonly cwd: string | undefined;
  readonly added?: number;
  readonly removed?: number;
  readonly running?: boolean;
  readonly density?: ToolCallDensity;
  readonly durationMs?: number;
  readonly loading?: boolean;
  readonly onExpand?: () => void;
}): ReactElement {
  return (
    <StepGroupFactsView
      facts={stepGroupFacts(items, running, durationMs)}
      cwd={cwd}
      added={added}
      removed={removed}
      running={running}
      density={density}
      loading={loading}
      onExpand={onExpand}
    />
  );
}

export function StepGroupFactsView({
  facts,
  cwd,
  added,
  removed,
  running,
  density,
  loading = false,
  onExpand,
}: {
  readonly facts: StepGroupFacts;
  readonly cwd: string | undefined;
  readonly added: number;
  readonly removed: number;
  readonly running: boolean;
  readonly density: ToolCallDensity;
  readonly loading?: boolean;
  readonly onExpand?: () => void;
}): ReactElement {
  const { line, thinkingOnly, entries, titled, hasContent } = facts;

  const [open, setOpen] = useStepGroupOpen(facts.openKey);

  const [showEarlier, setShowEarlier] = useState(false);
  const earlier = showEarlier ? 0 : Math.max(0, entries.length - 200);

  const preview = open !== true && running && density === "compact" && entries.length > 0;

  const expanded =
    !preview && (open ?? (running || (density === "detailed" && !thinkingOnly && entries.length > 0)));

  const panelId = useId();

  const triggerRef = useRef<HTMLButtonElement>(null);
  const callsRef = useRef<HTMLDivElement>(null);
  const pinRef = useRef(PINNED);

  const handleOpenChange = (next: boolean): void => {
    setOpen(next);
    if (next) onExpand?.();
  };

  const followPreview = (viewport: HTMLDivElement | null): (() => void) | undefined => {
    if (viewport === null || !preview) {
      pinRef.current = PINNED;

      return undefined;
    }

    const follow = (): void => {
      viewport.toggleAttribute("data-overflow", viewport.scrollHeight > viewport.clientHeight);

      if (pinRef.current.pinned) viewport.scrollTop = viewport.scrollHeight;
    };

    const record = (event: StepGroupPinEvent): void => {
      pinRef.current = nextPin(pinRef.current, event);
    };

    const input = (event: Event): void => record({ kind: "input", at: event.timeStamp });
    const lift = (): void => record({ kind: "pointer", down: false });
    const listeners = new AbortController();
    const options = { passive: true, signal: listeners.signal };
    viewport.addEventListener("wheel", input, options);
    viewport.addEventListener("touchmove", input, options);
    viewport.addEventListener("keydown", input, options);
    viewport.addEventListener(
      "pointerdown",
      () => record({ kind: "pointer", down: true }),
      options,
    );
    window.addEventListener("pointerup", lift, options);
    window.addEventListener("pointercancel", lift, options);
    viewport.addEventListener(
      "scroll",
      (event) => {
        record({
          kind: "scrolled",
          at: event.timeStamp,
          scrollTop: viewport.scrollTop,
          scrollHeight: viewport.scrollHeight,
          clientHeight: viewport.clientHeight,
        });
        follow();
      },
      options,
    );
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(viewport);

    for (const child of viewport.children) observer.observe(child);

    return () => {
      listeners.abort();
      observer.disconnect();
    };
  };

  const summaryLine = (
    <>
      <span {...props(stepGroupStyles.verb, running && activityStyles.shimmer)}>{line.verb}</span>
      {line.detail !== undefined && (
        <span {...props(truncate, stepGroupStyles.summary)}>{line.detail}</span>
      )}
      <ChangeStats added={added} removed={removed} />
    </>
  );

  if (!hasContent) {
    return (
      <div
        aria-busy={running || undefined}
        {...props(stepGroupStyles.root, stepGroupStyles.status)}
      >
        {summaryLine}
      </div>
    );
  }

  return (
    <Collapsible.Root
      open={expanded}
      onOpenChange={handleOpenChange}
      aria-busy={running || undefined}
      xstyle={stepGroupStyles.root}
    >
      <Collapsible.Trigger
        ref={triggerRef}
        variant="plain"
        aria-controls={expanded ? panelId : undefined}
        xstyle={[stepGroupStyles.toggle, focus.ring]}
      >
        {summaryLine}
        <Collapsible.Chevron xstyle={stepGroupStyles.chevron} />
      </Collapsible.Trigger>
      {(preview || expanded) && (
        <Collapsible.Preview
          id={panelId}
          ref={followPreview}
          data-nyte-scrollport={preview || undefined}
          data-step-preview={preview || undefined}
          xstyle={[stepGroupStyles.panel, preview && stepGroupStyles.preview]}
        >
          <div ref={callsRef} {...props(stepGroupStyles.calls)}>
            {expanded && earlier > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  flushSync(() => setShowEarlier(true));
                  const first = callsRef.current?.firstElementChild;
                  const step = first?.matches(FOCUSABLE) ? first : first?.querySelector(FOCUSABLE);
                  (step instanceof HTMLElement ? step : triggerRef.current)?.focus({
                    preventScroll: true,
                  });
                }}
                xstyle={stepGroupStyles.earlier}
              >
                Show {earlier} earlier steps
              </Button>
            )}
            {loading && entries.length === 0 && (
              <span {...props(stepGroupStyles.summary)}>Loading steps…</span>
            )}
            {entries.slice(earlier).map((entry) => (
              <StepEntryView
                key={entry.key}
                entry={entry}
                cwd={cwd}
                density={density}
                thinkingOnly={thinkingOnly}
                titled={titled}
                live={running}
              />
            ))}
          </div>
        </Collapsible.Preview>
      )}
    </Collapsible.Root>
  );
}
