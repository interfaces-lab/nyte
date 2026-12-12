import { create, props } from "@stylexjs/stylex";
import type { StyleXStyles } from "@stylexjs/stylex";
import { createContext, useContext, useEffect, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { Icon } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import { control, glyph, media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { taskStateForChat } from "../../lib/format.ts";
import { TaskMark, taskLabel } from "../../shared/task-mark.tsx";
import type { TaskState } from "../../shared/task-mark.tsx";
import { MorphText } from "../../shared/morph-text.tsx";
import { activityStyles } from "../shimmer.stylex.ts";
import { useTranscriptScope } from "../transcript-context.ts";
import type { ToolClass } from "../work-to-messages.ts";
import { toolCardStyles } from "./tool-card.stylex.ts";
import { ToolOutcome, toolLineStyles } from "./tool-line.tsx";
import { excerptText, outputExcerpt } from "./tool-output.tsx";
import { useFullResult } from "./use-full-result.ts";
import { toolFacts } from "./tool-facts.ts";
import { toolNoun, toolStatus, toolVerbs } from "./tool-words.ts";
import type { ToolMessage, ToolStatus } from "./tool-words.ts";

type DelegateToolClass = Extract<ToolClass, { readonly kind: "delegate" }>;

const SUBAGENT_TITLE = "Subagent";

/**
 * NEW GLUE standing in for the old `chats/` directory: the child chats a chat's agents started.
 * `live` is the `chats.watch` snapshot, which carries a child while its run goes; `list` reads
 * `chats.list{parent}`, which carries every child, settled ones included.
 */
export interface Subagents {
  readonly live: readonly ChatsRow[];
  readonly blocked: ReadonlySet<IdChat>;
  readonly list: (parent: IdChat) => Promise<readonly ChatsRow[]>;
  /** Opens a child chat in a tab next to its parent, with its row when one was read. */
  readonly open: (child: IdChat, parent: IdChat, row: ChatsRow | undefined) => void;
}

export const SubagentsContext = createContext<Subagents | undefined>(undefined);

/**
 * A parent's children: listed once, and listed again whenever one of them starts, stops or
 * changes state in the live snapshot. The live row wins over the listed one.
 */
export function useChildRows(parent: IdChat | undefined): readonly ChatsRow[] {
  return useSubagentRows(useContext(SubagentsContext), parent);
}

/** `useChildRows` for a component outside the transcript, which has no `SubagentsContext`. */
export function useSubagentRows(
  subagents: Subagents | undefined,
  parent: IdChat | undefined,
): readonly ChatsRow[] {
  const live =
    parent === undefined ? [] : (subagents?.live.filter((row) => row.parent === parent) ?? []);
  const changed = live.map((row) => `${row.id}:${row.status ?? ""}:${row.title}`).join(" ");
  const [listed, setListed] = useState<{
    readonly parent: IdChat | undefined;
    readonly rows: readonly ChatsRow[];
  }>({ parent: undefined, rows: [] });
  const list = subagents?.list;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads chats.list{parent} again each time the live snapshot shows a child start, settle or rename
  useEffect(() => {
    if (parent === undefined || list === undefined) return undefined;
    let current = true;
    list(parent).then(
      (rows) => {
        if (current) setListed({ parent, rows });
      },
      () => undefined,
    );

    return () => {
      current = false;
    };
  }, [parent, list, changed]);

  const rows = listed.parent === parent ? listed.rows : [];
  const byId = new Map(rows.map((row) => [row.id, row]));

  for (const row of live) byId.set(row.id, row);

  return [...byId.values()].toSorted((a, b) => a.created_at.localeCompare(b.created_at));
}

function childTitle(chat: ChatsRow | undefined, delegated: string | null = null): string {
  return chat?.title ?? delegated ?? SUBAGENT_TITLE;
}

const CALL_STATES = {
  running: "working",
  attention: "waiting",
  failure: "failed",
  success: "done",
  stopped: "done",
} as const satisfies Readonly<Record<ToolStatus["tone"], TaskState>>;

function callTaskState(status: ToolStatus): TaskState {
  return CALL_STATES[status.tone];
}

function taskEnded(state: TaskState): boolean {
  return state === "done" || state === "failed";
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

function SubagentStatusLine({
  state,
  words,
}: {
  readonly state: TaskState;
  readonly words: string;
}): ReactElement {
  return (
    <span {...props(styles.status, state === "waiting" && intent.warning)}>
      <span {...props(truncate, state === "working" && activityStyles.shimmer)}>{words}</span>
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
  const id = task?.id ?? child;
  const unread = task?.unread === true;
  const state = task === undefined ? callState : taskStateForChat(task, blocked);
  const words = task === undefined && state === "working" ? "Starting up" : taskLabel(state);

  const content = (
    <>
      <span aria-hidden="true" {...props(styles.indicator)}>
        <TaskMark state={state} unread={unread} />
      </span>
      <span {...props(styles.text)}>
        <span {...props(styles.titleRow)}>
          <span {...props(truncate, styles.title)}>{title}</span>
        </span>
        <SubagentStatusLine state={state} words={words} />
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
  const children = useChildRows(session);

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

  return (
    <div {...props(toolCardStyles.stack)}>
      <SubagentRow
        title={childTitle(task, toolClass.title)}
        task={task}
        child={child}
        parent={parent}
        callState={callTaskState(toolStatus(message))}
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
  const tasks = useChildRows(parent);

  const rows = messages.flatMap((message) => {
    const toolClass = message.state.class;

    return toolClass.kind === "delegate" ? [{ message, toolClass }] : [];
  });

  const states = rows.map(({ message, toolClass }) => {
    const task = findChild(tasks, toolClass);

    return task === undefined
      ? callTaskState(toolStatus(message))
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
  const label = childTitle(undefined, toolClass.title);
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
            : () => openChild(child, parent, undefined)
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
