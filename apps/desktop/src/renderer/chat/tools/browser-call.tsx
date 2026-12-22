import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { toolFacts } from "@nyte-ai/sdk/view";
import type { BrowserStep, ToolFacts } from "@nyte-ai/sdk/view";
import type { IconName } from "@nyte-ai/ui/icon";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { ToolCard, ToolMark, ToolVerb } from "./tool-card.tsx";
import { toolCardStyles } from "./tool-card.stylex.ts";
import { ToolImages } from "./tool-images.tsx";
import { ToolOutcome } from "./tool-line.tsx";
import { useFullResult } from "./use-full-result.ts";

interface StepCopy {
  readonly icon: IconName;
  readonly running: string;
  readonly done: string;
  readonly subject?: string;
  readonly muted?: string;
}

const styles = create({
  steps: {
    display: "flex",
    flexDirection: "column",
    paddingBlock: space.s1,
    paddingInline: space.s2,
  },
  detail: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1,
    minWidth: 0,
    paddingBlockEnd: space.s1_5,
  },
  preview: { display: "flex", flexDirection: "column", padding: space.s2 },
  shots: { paddingInline: space.s2 },
});

/** What the agent did in its browser: one step as a line, several as a card of them. */
export function BrowserCallsView({
  steps,
}: {
  readonly steps: readonly BrowserStep[];
}): ReactElement | null {
  const [open, setOpen] = useState(false);
  const last = steps.at(-1);

  if (last === undefined) return null;

  if (steps.length === 1) return <BrowserStepRow step={last} reads />;

  const facts = toolFacts(last.call);
  const running = facts.running;
  const opened = steps.find((step) => step.tool === "browser_open");
  const page = opened === undefined ? undefined : browserCopy(opened).subject;

  return (
    <ToolCard
      label="Browser"
      mark={<ToolMark icon="browser" running={running} />}
      onOpenChange={setOpen}
      title={
        <>
          <ToolVerb running={running}>{running ? browserCopy(last).running : "Browsed"}</ToolVerb>
          {page !== undefined && <span {...props(toolCardStyles.muted)}>{page}</span>}
          <ToolOutcome status={facts.status} />
        </>
      }
      aside={`${String(steps.length)} steps`}
      preview={running ? undefined : <BrowserPreview steps={steps} facts={facts} />}
    >
      <div {...props(styles.steps)}>
        {steps.map((step) => (
          <BrowserStepRow key={step.call.id} step={step} reads={open} />
        ))}
      </div>
    </ToolCard>
  );
}

function BrowserPreview({
  steps,
  facts,
}: {
  readonly steps: readonly BrowserStep[];
  readonly facts: ToolFacts;
}): ReactNode {
  if (facts.status.tone === "failure") {
    return (
      <div {...props(styles.preview, hairline.blockStart)}>
        <p {...props(text.sm, toolCardStyles.failure)}>{facts.output}</p>
      </div>
    );
  }

  const shots = steps.map((step) => step.call.images).findLast((images) => images.length > 0);

  return shots === undefined ? null : (
    <div {...props(styles.shots, hairline.blockStart)}>
      <ToolImages images={shots} />
    </div>
  );
}

function BrowserStepRow({
  step,
  reads,
}: {
  readonly step: BrowserStep;
  readonly reads: boolean;
}): ReactElement {
  const copy = browserCopy(step);
  const facts = toolFacts(useFullResult(step.call, reads));
  const running = facts.running;
  const detail = stepDetail(step, facts);

  return (
    <div {...props(toolCardStyles.stack)}>
      <div {...props(toolCardStyles.line)}>
        <ToolMark icon={copy.icon} running={running} />
        <ToolVerb running={running}>{running ? copy.running : copy.done}</ToolVerb>
        {copy.subject !== undefined && (
          <span {...props(toolCardStyles.subject)}>{copy.subject}</span>
        )}
        {copy.muted !== undefined && <span {...props(toolCardStyles.muted)}>{copy.muted}</span>}
        <ToolOutcome status={facts.status} />
      </div>
      {detail !== null && <div {...props(styles.detail, toolCardStyles.hang)}>{detail}</div>}
    </div>
  );
}

function stepDetail(step: BrowserStep, facts: ToolFacts): ReactNode {
  if (facts.running) return null;

  if (facts.status.tone === "failure") {
    return <p {...props(text.sm, toolCardStyles.failure)}>{facts.output}</p>;
  }

  if (step.tool === "browser_console" || step.tool === "browser_evaluate") {
    return facts.output === "" ? null : <pre {...props(toolCardStyles.mono)}>{facts.output}</pre>;
  }

  const shots = step.call.images;

  return shots.length === 0 ? null : <ToolImages images={shots} />;
}

function browserCopy({ tool, call }: BrowserStep): StepCopy {
  const args = call.args;
  const said = (key: string): string | undefined => {
    const value = args?.[key];

    return typeof value === "string" ? value : undefined;
  };

  const quoted = (key: string): string | undefined => {
    const value = said(key);

    return value === undefined ? undefined : `“${value}”`;
  };

  switch (tool) {
    case "browser_open":
      return {
        icon: "globe",
        running: "Opening",
        done: "Opened",
        subject: said("url")?.replace(/^https?:\/\//u, ""),
      };
    case "browser_navigate": {
      const to = said("to");

      if (to === "reload") return { icon: "refresh", running: "Reloading", done: "Reloaded" };

      if (to === "back" || to === "forward") {
        return {
          icon: to === "back" ? "arrow-left" : "arrow-right",
          running: `Going ${to}`,
          done: `Went ${to}`,
        };
      }

      return {
        icon: "globe",
        running: "Navigating to",
        done: "Navigated to",
        subject: said("url")?.replace(/^https?:\/\//u, ""),
      };
    }
    case "browser_close":
      return args?.["all"] === true
        ? { icon: "x", running: "Closing pages", done: "Closed pages" }
        : { icon: "x", running: "Closing page", done: "Closed page", muted: said("page") };
    case "browser_pages":
      return { icon: "list", running: "Listing pages", done: "Listed pages" };
    case "browser_snapshot":
      return { icon: "eye", running: "Reading page", done: "Read page", muted: said("ref") };
    case "browser_click":
      return {
        icon: "cursor-click",
        running: "Clicking",
        done:
          args?.["double"] === true
            ? "Double-clicked"
            : args?.["button"] === "right"
              ? "Right-clicked"
              : "Clicked",
        muted: said("ref"),
      };
    case "browser_type":
      return {
        icon: "keyboard",
        running: "Typing",
        done: args?.["submit"] === true ? "Typed and submitted" : "Typed",
        subject: quoted("text"),
        muted: said("ref"),
      };
    case "browser_press":
      return { icon: "return", running: "Pressing", done: "Pressed", subject: said("key") };
    case "browser_scroll": {
      const direction = said("direction");

      return {
        icon: direction === "up" || direction === "top" ? "mouse-scroll-up" : "mouse-scroll-down",
        running: "Scrolling",
        done: "Scrolled",
        subject: direction,
      };
    }
    case "browser_wait": {
      const ms = args?.["ms"];

      return {
        icon: "hourglass",
        running: "Waiting for",
        done: "Waited for",
        subject:
          args?.["for"] === "text"
            ? quoted("text")
            : args?.["for"] === "delay"
              ? `${String((typeof ms === "number" ? ms : 1000) / 1000)} s`
              : "page load",
      };
    }
    case "browser_console":
      return { icon: "console", running: "Reading console", done: "Read console" };
    case "browser_capture":
      return { icon: "camera", running: "Taking screenshot", done: "Took screenshot" };
    case "browser_evaluate":
      return {
        icon: "code-brackets",
        running: "Running JS",
        done: "Ran JS",
        muted: said("expression"),
      };
    case "browser_dialog":
      return { icon: "bubble", running: "Answering dialog", done: "Answered dialog" };
    case "browser_steps":
      return {
        icon: "cursor-click",
        running: "Using page",
        done: "Used page",
        muted: Array.isArray(args?.["steps"]) ? `${String(args["steps"].length)} steps` : undefined,
      };
    default: {
      const _exhaustive: never = tool;

      return _exhaustive;
    }
  }
}
