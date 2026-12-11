import { create, keyframes, props } from "@stylexjs/stylex";
import type { StyleXStyles } from "@stylexjs/stylex";
import { useEffect, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import type { IdChat } from "@nyte-ai/sdk/server";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { Icon } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { control, glyph, media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { MorphText } from "../../components/morph-text.tsx";
import { TaskMark, taskLabel } from "../../components/task-mark.tsx";
import type { TaskState } from "../../components/task-mark.tsx";
import { proseStyles } from "../../markdown/prose.stylex.ts";
import { activityStyles } from "../activity.stylex.ts";
import {
  agentGroupSummary,
  callTaskState,
  entrySpokenText,
  taskEnded,
  toolNoun,
  toolVerbs,
} from "../presentation.ts";
import type { ToolClass } from "../presentation.ts";
import type { StepToolData } from "../step-entries.ts";
import { useTranscriptScope } from "../transcript-context.tsx";
import type { SubagentSummary } from "../transcript-context.tsx";
import { toolCardStyles } from "./tool-card.tsx";
import { ToolOutcome, toolLineStyles } from "./tool-line.tsx";
import { excerptText, outputExcerpt } from "./tool-output.tsx";

type DelegateToolClass = Extract<ToolClass, { readonly kind: "delegate" }>;

const HOLD_MS = 1200;

function useSubagentScope() {
  const scope = useTranscriptScope();
  useMountEffect(() => scope?.onRequestSubagents?.());
  return scope;
}

const rollIn = keyframes({
  from: { opacity: 0, transform: "translateY(calc(100% + 1px))" },
  to: { opacity: 1, transform: "none" },
});

const rollOut = keyframes({
  from: { transform: "none" },
  to: { transform: "translateY(calc(-100% - 1px))" },
});

const rollStyles = create({
  root: {
    display: "inline-grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    minWidth: 0,
    maxWidth: "100%",
    overflow: "clip",
  },
  rolling: {
    maskImage:
      "linear-gradient(to bottom, transparent 0, #000 6px, #000 calc(100% - 6px), transparent 100%)",
  },
  item: {
    gridArea: "1 / 1",
    minWidth: 0,
    animationDuration: motion.durationSlow,
    animationTimingFunction: motion.easeOutQuint,
    animationFillMode: "both",
  },
  in: { animationName: rollIn },
  out: { animationName: rollOut },
});

function TextRoll({
  text,
  itemStyle,
}: {
  readonly text: string;
  readonly itemStyle?: StyleXStyles;
}): ReactElement {
  const [shown, setShown] = useState<{
    readonly text: string;
    readonly outgoing: string | undefined;
    readonly at: number;
  }>(() => ({
    text,
    outgoing: undefined,
    at: typeof performance !== "undefined" ? performance.now() : 0,
  }));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- roll timer, restarted per incoming text and finished roll
  useEffect(() => {
    if (text === shown.text) return undefined;

    const timer = window.setTimeout(
      () => {
        const still =
          shown.text === "" ||
          text === "" ||
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;

        setShown({ text, outgoing: still ? undefined : shown.text, at: performance.now() });
      },
      Math.max(0, shown.at + HOLD_MS - performance.now()),
    );

    return () => window.clearTimeout(timer);
  }, [text, shown]);

  const rolling = shown.outgoing !== undefined;

  return (
    <span {...props(rollStyles.root, rolling && rollStyles.rolling)}>
      {rolling && (
        <span
          key="out"
          aria-hidden="true"
          onAnimationEnd={() => setShown((current) => ({ ...current, outgoing: undefined }))}
          {...props(truncate, rollStyles.item, rollStyles.out)}
        >
          <span {...props(itemStyle)}>{shown.outgoing}</span>
        </span>
      )}
      {shown.text !== "" && (
        <span key={shown.at} {...props(truncate, rollStyles.item, rolling && rollStyles.in)}>
          <span {...props(itemStyle)}>{shown.text}</span>
        </span>
      )}
    </span>
  );
}

const styles = create({
  row: {
    display: "flex",
    alignItems: "flex-start",
    gap: space.s2,
    width: "100%",
    minWidth: 0,
    paddingBlock: 0,
    paddingInline: 0,
    minHeight: control.heightSm,
    textAlign: "start",
  },
  header: { paddingBlock: space.s1_5 },
  nested: { display: "flex", flexDirection: "column", marginTop: space.s2_5 },
  nestedRow: { paddingBlock: space.s0_5, paddingInlineStart: space.s3 },
  indicator: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: glyph.lg,
    height: type.leadingLg,
    paddingInlineStart: space.s0_5,
  },
  text: {
    display: "flex",
    flex: "1 1 0",
    flexDirection: "column",
    gap: space.s0_5,
    minWidth: 0,
  },
  titleRow: { display: "flex", alignItems: "center", gap: space.s1_5, minWidth: 0 },
  title: { minWidth: 0, color: role.contentPrimary },
  model: { flexShrink: 2, minWidth: 0, color: role.contentSecondary },
  status: { display: "flex", minWidth: 0, color: role.contentSecondary },
  detailsRow: { display: "flex", alignItems: "center", gap: space.s1 },
  agent: { minWidth: 0, maxWidth: "100%" },
  agentButton: {
    display: "inline-block",
    flex: "0 1 auto",
    alignSelf: "auto",
    borderRadius: radius.indicator,
    textDecorationLine: "underline",
    textDecorationColor: {
      default: "transparent",
      ":hover": { [media.hover]: "currentColor" },
      ":focus-visible": "currentColor",
    },
    transitionProperty: "text-decoration-color",
    transitionDuration: {
      default: motion.durationFast,
      ":hover": { [media.hover]: "0s" },
      ":focus-visible": "0s",
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  agentIcon: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "1em",
    height: "1em",
    verticalAlign: "-0.0714em",
    marginInlineEnd: "0.2857em",
    userSelect: "none",
  },
  chevronTrigger: {
    display: "inline-flex",
    alignItems: "center",
    flexShrink: 0,
    alignSelf: "stretch",
    "--_chevron": { default: null, ":focus-visible": "1", "[data-panel-open]": "1" },
    "--_chevron-color": { default: null, "[data-panel-open]": role.contentTertiary },
  },
  output: {
    boxSizing: "border-box",
    maxHeight: 280,
    paddingBlock: space.s0_5,
    overflowY: "auto",
    color: role.contentSecondary,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    userSelect: "text",
  },
});

function AgentIcon(): ReactElement {
  return (
    <span aria-hidden="true" {...props(styles.agentIcon)}>
      <Icon name="agent" size="sm" />
    </span>
  );
}

function AgentLink({
  open,
  children,
}: {
  readonly open: (() => void) | undefined;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <span {...props(toolLineStyles.details, styles.detailsRow)}>
      {open === undefined ? (
        <span {...props(truncate, styles.agent)}>{children}</span>
      ) : (
        <Row.Primary
          onClick={open}
          xstyle={[truncate, styles.agent, styles.agentButton, focus.ring]}
        >
          {children}
        </Row.Primary>
      )}
    </span>
  );
}

function SubagentRow({
  title,
  task,
  callState,
  onOpenSubagent,
  xstyle,
}: {
  readonly title: string;
  readonly task: SubagentSummary | undefined;
  readonly callState: TaskState;
  readonly onOpenSubagent: ((chatId: IdChat) => void) | undefined;
  readonly xstyle: StyleXStyles;
}): ReactElement {
  const id = task?.id;
  const state = task?.state ?? callState;
  const words = task === undefined && state === "working" ? "Starting up" : taskLabel(state);

  const content = (
    <>
      <span aria-hidden="true" {...props(styles.indicator)}>
        <TaskMark state={state} unread={task?.unread === true} />
      </span>
      <span {...props(styles.text)}>
        <span {...props(styles.titleRow)}>
          <span {...props(truncate, styles.title)}>{title}</span>
          {task?.model !== undefined && (
            <span {...props(truncate, styles.model)}>{task.model}</span>
          )}
        </span>
        <span {...props(styles.status, state === "waiting" && intent.warning)}>
          <TextRoll
            text={task?.activity ?? words}
            itemStyle={state === "working" ? activityStyles.shimmer : undefined}
          />
        </span>
      </span>
    </>
  );

  if (id === undefined || onOpenSubagent === undefined) {
    return <div {...props(styles.row, xstyle)}>{content}</div>;
  }

  return (
    <Row.Primary onClick={() => onOpenSubagent(id)} xstyle={[styles.row, xstyle, focus.ring]}>
      {content}
    </Row.Primary>
  );
}

export function SubagentCallView({
  tool,
  toolClass,
}: {
  readonly tool: StepToolData;
  readonly toolClass: DelegateToolClass;
}): ReactElement {
  const scope = useSubagentScope();
  const childId = toolClass.child;
  const task = childId === undefined ? undefined : scope?.subagentsById?.get(childId);

  return (
    <div {...props(toolCardStyles.stack)}>
      <SubagentRow
        title={task?.title ?? toolClass.title ?? "Subagent"}
        task={task}
        callState={callTaskState(tool.status)}
        onOpenSubagent={scope?.onOpenSubagent}
        xstyle={styles.header}
      />
      {task?.children !== undefined && task.children.length > 0 && (
        <div {...props(styles.nested)}>
          {task.children.map((child) => (
            <SubagentRow
              key={child.id}
              title={child.title}
              task={child}
              callState={child.state}
              onOpenSubagent={scope?.onOpenSubagent}
              xstyle={styles.nestedRow}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function SubagentGroupView({
  tools,
}: {
  readonly tools: readonly StepToolData[];
}): ReactElement {
  const scope = useSubagentScope();

  const states = tools.map((tool) => {
    const childId = tool.toolClass.kind === "delegate" ? tool.toolClass.child : undefined;
    const task = childId === undefined ? undefined : scope?.subagentsById?.get(childId);

    return task?.state ?? callTaskState(tool.status);
  });

  const summary = agentGroupSummary(states);
  const going = states.some((state) => !taskEnded(state));

  return (
    <div {...props(toolCardStyles.stack)}>
      {tools.length > 1 && (
        <div {...props(toolLineStyles.line)}>
          <span {...props(toolLineStyles.action, going && activityStyles.shimmer)}>
            <MorphText text={summary.title} />
          </span>
          {summary.detail !== undefined && (
            <span {...props(toolLineStyles.outcome)}>{summary.detail}</span>
          )}
        </div>
      )}
      {tools.map((tool) =>
        tool.toolClass.kind === "delegate" ? (
          <SubagentCallView key={tool.key} tool={tool} toolClass={tool.toolClass} />
        ) : null,
      )}
    </div>
  );
}

export function SubagentLineView({
  toolClass,
  tool,
}: {
  readonly toolClass: DelegateToolClass;
  readonly tool: StepToolData;
}): ReactElement {
  const scope = useSubagentScope();
  const [open, setOpen] = useState(false);

  const { status } = tool;
  const running = status.tense === "running";
  const verbs = toolVerbs(toolClass);
  const verb = status.tense === "none" ? undefined : verbs[status.tense];

  const rawOutput = running
    ? (tool.liveOutput ?? "")
    : entrySpokenText(tool.resultEntry) || tool.step.text || "";
  const output = excerptText(outputExcerpt(rawOutput));
  const child = toolClass.child;
  const task = child === undefined ? undefined : scope?.subagentsById?.get(child);
  const label = task?.title ?? toolClass.title ?? "Subagent";
  const expandable = output.trim() !== "";
  const openChild =
    child !== undefined && scope?.onOpenSubagent !== undefined
      ? () => scope.onOpenSubagent?.(child)
      : undefined;

  const line = (
    <div
      {...props(
        toolLineStyles.line,
        (expandable || openChild !== undefined) && toolLineStyles.clickable,
        status.tone === "stopped" && toolLineStyles.dimmed,
      )}
    >
      {verb !== undefined &&
        (expandable ? (
          <Collapsible.Trigger
            variant="plain"
            tabIndex={-1}
            aria-hidden="true"
            xstyle={[toolLineStyles.action, running && activityStyles.shimmer]}
          >
            <MorphText text={verb} />
          </Collapsible.Trigger>
        ) : (
          <span {...props(toolLineStyles.action, running && activityStyles.shimmer)}>
            <MorphText text={verb} />
          </span>
        ))}
      <AgentLink open={openChild}>
        <AgentIcon />
        {label}
      </AgentLink>
      {verb === undefined && <span {...props(toolLineStyles.action)}>{toolNoun(toolClass)}</span>}
      <ToolOutcome status={status} />
      {expandable && (
        <Collapsible.Trigger
          variant="plain"
          aria-label="Show result"
          xstyle={[styles.chevronTrigger, focus.ringInset]}
        >
          <Collapsible.Chevron size="xs" xstyle={toolLineStyles.chevron} />
        </Collapsible.Trigger>
      )}
    </div>
  );

  if (!expandable) return line;

  return (
    <Collapsible.Root open={open} onOpenChange={setOpen} xstyle={toolCardStyles.stack}>
      {line}
      <Collapsible.Panel data-tool-body role="region" aria-label="Result">
        <div data-nyte-scrollport {...props(styles.output)}>
          {output.trimEnd()}
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

export function SubagentReportLine({
  fromChat,
  title,
  state = "done",
  held = false,
}: {
  readonly fromChat: IdChat;
  readonly title?: string;
  readonly state?: TaskState;
  readonly held?: boolean;
}): ReactElement {
  const scope = useSubagentScope();
  const task = scope?.subagentsById?.get(fromChat);
  const open =
    scope?.onOpenSubagent !== undefined ? () => scope.onOpenSubagent?.(fromChat) : undefined;

  return (
    <div {...props(toolLineStyles.line, open !== undefined && toolLineStyles.clickable)}>
      <span {...props(state === "failed" && intent.danger, toolLineStyles.action)}>
        <MorphText text={taskLabel(state)} />
      </span>
      <AgentLink open={open}>
        <AgentIcon />
        {task?.title ?? title ?? "Subagent"}
      </AgentLink>
      {held && (
        <span {...props(intent.warning, toolLineStyles.outcome)}>
          · Held until your next message
        </span>
      )}
    </div>
  );
}

export function SubagentCitation({
  chatId,
  label,
}: {
  readonly chatId: IdChat;
  readonly label: string;
}): ReactElement {
  const scope = useSubagentScope();
  const task = scope?.subagentsById?.get(chatId);
  const name = label === "" || label === chatId ? (task?.title ?? "Subagent") : label;
  const state = task?.state ?? "done";

  return (
    <a
      href={`agent:${chatId}`}
      data-citation="agent"
      {...props(intent.primary, proseStyles.link)}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        scope?.onOpenSubagent?.(chatId);
      }}
    >
      <span {...props(proseStyles.linkLead)}>
        <span aria-hidden="true" {...props(proseStyles.linkIcon)}>
          {state === "done" ? <Icon name="agent" size="xs" /> : <TaskMark state={state} />}
        </span>
        {name}
      </span>
    </a>
  );
}
