import { create, props } from "@stylexjs/stylex";
import type { StyleXStyles } from "@stylexjs/stylex";
import { createContext, useContext, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import type { ChatsRow, IdChat, ModelsView } from "@nyte-ai/sdk/server";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { Icon } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import { control, glyph, media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import {
  agentActivity,
  parseTimestampMs,
  taskEnded,
  taskLabel,
  taskStateForChat,
  toolFacts,
  toolNoun,
  toolStatus,
  toolTaskState,
  toolVerbs,
} from "@nyte-ai/sdk/view";
import type { FamilyRows } from "@nyte-ai/sdk/react";
import { modelDisplayName } from "../../models/picker-state.ts";
import { TaskMark } from "../../shared/task-mark.tsx";
import { TextRoll } from "../../shared/text-roll.tsx";
import type { TaskState, ToolClass, ToolMessage } from "@nyte-ai/sdk/view";
import { MorphText } from "../../shared/morph-text.tsx";
import { activityStyles } from "../shimmer.stylex.ts";
import { useTranscriptScope } from "../transcript-context.ts";
import { toolCardStyles } from "./tool-card.stylex.ts";
import { ToolOutcome, toolLineStyles } from "./tool-line.tsx";
import { excerptText, outputExcerpt } from "./tool-output.tsx";
import { useFullResult } from "./use-full-result.ts";

type DelegateToolClass = Extract<ToolClass, { readonly kind: "delegate" }>;

const SUBAGENT_TITLE = "Subagent";

/**
 * NEW GLUE standing in for the old `chats/` directory: the child chats a chat's agents started.
 * `family` is the chat's agents and theirs, read once for every card, line and link of its
 * transcript: `chats.list{parent, nested}`, with the `chats.watch` rows of those whose run goes
 * laid over it.
 */
export interface Subagents {
  readonly family: FamilyRows;
  readonly blocked: ReadonlySet<IdChat>;
  /**
   * Opens a child chat, with its row when one was read: `"next-to-parent"` in the one preview tab
   * right after its parent's, as the transcript opens it, and otherwise in a tab of its own.
   */
  readonly open: (
    child: IdChat,
    parent: IdChat,
    row: ChatsRow | undefined,
    intent?: "next-to-parent",
  ) => void;
  /** The models the server offers, which name an agent's model beside its title. */
  readonly models: ModelsView | undefined;
}

export const SubagentsContext = createContext<Subagents | undefined>(undefined);

const NO_FAMILY: FamilyRows = { rows: [], listed: false };

function useFamily(): FamilyRows {
  return useContext(SubagentsContext)?.family ?? NO_FAMILY;
}

function childTitle(chat: ChatsRow | undefined, delegated: string | null = null): string {
  return chat?.title ?? delegated ?? SUBAGENT_TITLE;
}

export function agentGroupSummary(states: readonly TaskState[]): {
  readonly title: string;
  readonly detail: string | undefined;
} {
  const total = states.length;
  const going = states.filter((state) => !taskEnded(state)).length;
  const done = taskLabel("done").toLowerCase();

  if (going > 0) {
    return {
      title: `Running ${String(total)} agents…`,
      detail: going === total ? undefined : `(${String(total - going)} ${done})`,
    };
  }
  const failed = states.filter((state) => state === "failed").length;

  return {
    title: `${String(total)} agents ${done}`,
    detail: failed === 0 ? undefined : `· ${String(failed)} ${taskLabel("failed").toLowerCase()}`,
  };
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
  stopped: { display: "inline-flex", color: role.contentTertiary },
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

function useOpenChild(): Subagents["open"] | undefined {
  return useContext(SubagentsContext)?.open;
}

function useBlocked(): ReadonlySet<IdChat> | undefined {
  return useContext(SubagentsContext)?.blocked;
}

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

function SubagentModel({
  provider,
  id,
}: {
  readonly provider: string | undefined;
  readonly id: string | undefined;
}): ReactElement | null {
  const models = useContext(SubagentsContext)?.models;
  const name = modelDisplayName(
    models,
    provider === undefined || id === undefined ? undefined : { provider, id },
  );

  if (name === undefined) return null;

  return <span {...props(truncate, styles.model)}>{name}</span>;
}

function SubagentStatusLine({
  state,
  words,
}: {
  readonly state: TaskState;
  readonly words: string;
}): ReactElement {
  return (
    <span {...props(styles.status, state === "waiting" && intent.warning)}>
      <TextRoll text={words} itemStyle={state === "working" ? activityStyles.shimmer : undefined} />
    </span>
  );
}

function SubagentRow({
  title,
  task,
  child,
  parent,
  callState,
  xstyle,
}: {
  readonly title: string;
  readonly task: ChatsRow | undefined;
  readonly child: IdChat | undefined;
  readonly parent: IdChat | undefined;
  readonly callState: TaskState;
  readonly xstyle: StyleXStyles;
}): ReactElement {
  const open = useOpenChild();
  const blocked = useBlocked();
  const family = useFamily();
  const id = task?.id ?? child;
  const unread = task?.unread === true;
  const state = task === undefined ? callState : taskStateForChat(task, blocked);
  const stopped = state === "done" && task?.status === "stopped";
  const activity =
    state === "working" ? agentActivity(task?.activity, task?.folder, family.rows) : undefined;
  const words = stopped
    ? "Stopped"
    : task === undefined && state === "working"
      ? "Starting up"
      : (activity ?? taskLabel(state));

  const content = (
    <>
      <span aria-hidden="true" {...props(styles.indicator)}>
        {stopped ? (
          <span {...props(styles.stopped)}>
            <Icon name="circle-ban" size="sm" />
          </span>
        ) : (
          <TaskMark state={state} unread={unread} />
        )}
      </span>
      <span {...props(styles.text)}>
        <span {...props(styles.titleRow)}>
          <span {...props(truncate, styles.title)}>{title}</span>
          {task !== undefined && (
            <SubagentModel provider={task.model?.provider} id={task.model?.id} />
          )}
        </span>
        <SubagentStatusLine key={String(family.listed)} state={state} words={words} />
      </span>
    </>
  );

  if (id === undefined || parent === undefined || open === undefined) {
    return <div {...props(styles.row, xstyle)}>{content}</div>;
  }

  return (
    <Row.Primary
      data-subagent-row={id}
      onClick={() => open(id, parent, task)}
      xstyle={[styles.row, xstyle, focus.ring]}
    >
      {content}
    </Row.Primary>
  );
}

function SubagentNestedRows({ session }: { readonly session: IdChat }): ReactElement | null {
  const children = useFamily().rows.filter((row) => row.parent === session && row.side !== true);

  if (children.length === 0) return null;

  return (
    <div {...props(styles.nested)}>
      {children.map((child) => (
        <SubagentRow
          key={child.id}
          title={childTitle(child)}
          task={child}
          child={child.id}
          parent={session}
          callState="done"
          xstyle={styles.nestedRow}
        />
      ))}
    </div>
  );
}

function findChild(rows: readonly ChatsRow[], toolClass: DelegateToolClass): ChatsRow | undefined {
  return toolClass.child === null ? undefined : rows.find((row) => row.id === toolClass.child);
}

/**
 * Where a delegate call's agent stands by the call alone, before its chat's row is read. A
 * background call answers at once, so until the row arrives its agent is starting up, not done.
 * A row that will never arrive is told apart by the listing: it has answered and holds a child
 * made after the call did, so this one's row is off its page and the call's own state stands.
 */
export function callTaskState(
  message: ToolMessage,
  toolClass: DelegateToolClass,
  parent: IdChat | undefined,
  family: FamilyRows,
): TaskState {
  const status = toolStatus(message);
  const answered = message.status.kind === "settled" ? message.status.endedAt : undefined;

  return toolClass.role === "create" &&
    status.tone === "success" &&
    family.listed &&
    answered !== undefined &&
    !family.rows.some((row) => row.parent === parent && parseTimestampMs(row.created_at) > answered)
    ? "working"
    : toolTaskState(status);
}

export function SubagentCallView({
  message,
  toolClass,
  task,
  parent,
}: {
  readonly message: ToolMessage;
  readonly toolClass: DelegateToolClass;
  readonly task: ChatsRow | undefined;
  readonly parent: IdChat | undefined;
}): ReactElement {
  const child = task?.id ?? toolClass.child ?? undefined;
  const family = useFamily();

  return (
    <div {...props(toolCardStyles.stack)}>
      <SubagentRow
        title={childTitle(task, toolClass.title)}
        task={task}
        child={child}
        parent={parent}
        callState={callTaskState(message, toolClass, parent, family)}
        xstyle={styles.header}
      />
      {child !== undefined && <SubagentNestedRows session={child} />}
    </div>
  );
}

export function SubagentGroupView({
  messages,
  parent,
}: {
  readonly messages: readonly ToolMessage[];
  readonly parent: IdChat | undefined;
}): ReactElement {
  const blocked = useBlocked();
  const family = useFamily();
  const tasks = family.rows;

  const rows = messages.flatMap((message) => {
    const toolClass = message.state.class;

    return toolClass.kind === "delegate" ? [{ message, toolClass }] : [];
  });

  const states = rows.map(({ message, toolClass }) => {
    const task = findChild(tasks, toolClass);

    return task === undefined
      ? callTaskState(message, toolClass, parent, family)
      : taskStateForChat(task, blocked);
  });

  const summary = agentGroupSummary(states);
  const going = states.some((state) => !taskEnded(state));

  return (
    <div {...props(toolCardStyles.stack)}>
      {rows.length > 1 && (
        <div {...props(toolLineStyles.line)}>
          <span {...props(toolLineStyles.action, going && activityStyles.shimmer)}>
            <MorphText text={summary.title} />
          </span>
          {summary.detail !== undefined && (
            <span {...props(toolLineStyles.outcome)}>{summary.detail}</span>
          )}
        </div>
      )}
      {rows.map(({ message, toolClass }) => (
        <SubagentCallView
          key={message.id}
          message={message}
          toolClass={toolClass}
          task={findChild(tasks, toolClass)}
          parent={parent}
        />
      ))}
    </div>
  );
}

export function SubagentLineView({
  toolClass,
  message,
}: {
  readonly toolClass: DelegateToolClass;
  readonly message: ToolMessage;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const openChild = useOpenChild();
  const parent = useTranscriptScope()?.chatId;
  const state = useFullResult(message, open);
  const { status, running, verb, ...facts } = toolFacts(message, {
    state,
    verbs: toolVerbs(toolClass),
    output: "progress-while-unsettled",
  });
  const output = excerptText(outputExcerpt(facts.output));
  const child = toolClass.child ?? undefined;
  const task = findChild(useFamily().rows, toolClass);
  const label = childTitle(task, toolClass.title);
  const expandable = output.trim() !== "";

  const line = (
    <div
      {...props(
        toolLineStyles.line,
        (expandable || child !== undefined) && toolLineStyles.clickable,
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
      <AgentLink
        open={
          child === undefined || parent === undefined || openChild === undefined
            ? undefined
            : () => openChild(child, parent, task)
        }
      >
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
