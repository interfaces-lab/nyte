import { create, props } from "@stylexjs/stylex";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, ReactNode, RefObject } from "react";
import type { IdChat } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { button, control, glyph, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { TaskMark } from "../../shared/task-mark.tsx";
import { groupMark, taskEnded, taskLabel } from "@nyte-ai/sdk/view";
import type { Task, TaskState } from "@nyte-ai/sdk/view";
import { tray } from "../../theme/schema.stylex.ts";
import { Tray } from "../../shared/tray.tsx";
import { chatTrays } from "./tray-view.ts";

const BULK_MIN = 2;

const styles = create({
  root: { display: "contents" },
  detail: { height: "70dvh", minHeight: 220 },
  pillCount: { fontVariantNumeric: "tabular-nums" },
  pillMark: {
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
    width: glyph.md,
    height: glyph.md,
    marginInlineStart: `calc(-1 * ${space.s0_5})`,
  },
  secondary: { color: role.contentSecondary },
  section: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    minHeight: tray.rowHeight,
    paddingInlineStart: `calc(${tray.paddingInline} - ${tray.rowInset})`,
    paddingInlineEnd: space.s0_5,
    color: role.contentTertiary,
  },
  later: { marginBlockStart: space.s1 },
  count: { fontVariantNumeric: "tabular-nums" },
  sectionAction: {
    display: "flex",
    marginInlineStart: "auto",
    marginInlineEnd: `calc((${control.heightSm} - ${glyph.sm}) / 2 - ${button.paddingInlineSm})`,
  },
  swap: { display: "inline-block", whiteSpace: "nowrap" },
  slot: {
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
    width: glyph.md,
    height: glyph.md,
  },
  quiet: { color: role.contentTertiary },
});

export function useStopTasks<Id extends string, Outcome>(stopOne: (id: Id) => Promise<Outcome>) {
  const [stopping, setStopping] = useState<ReadonlySet<string>>(new Set());
  const [result, setResult] = useState<
    { readonly failed: boolean; readonly outcomes?: readonly Outcome[] } | undefined
  >();
  const latest = useRef(0);

  const run = (ids: readonly Id[]): void => {
    latest.current += 1;
    const attempt = latest.current;
    setStopping((current) => new Set([...current, ...ids]));
    void Promise.all(ids.map(stopOne))
      .then(
        (outcomes) => {
          if (attempt === latest.current) setResult({ failed: false, outcomes });
        },
        () => {
          if (attempt === latest.current) setResult({ failed: true });
        },
      )
      .finally(() =>
        setStopping(
          (current) => new Set([...current].filter((id) => !ids.some((one) => one === id))),
        ),
      );
  };

  return {
    stopping,
    run,
    failed: result?.failed === true,
    outcomes: result?.outcomes,
    reset: () => {
      latest.current += 1;
      setResult(undefined);
    },
  };
}

type StopTasks<Id extends string> = ReturnType<typeof useStopTasks<Id, unknown>>;

export function TaskGlyph({
  state,
  unread = false,
  job = false,
  stopped = false,
}: {
  readonly state: TaskState;
  readonly unread?: boolean;
  readonly job?: boolean;
  readonly stopped?: boolean;
}): ReactElement | null {
  if (!taskEnded(state) || (state === "done" && unread)) {
    return <TaskMark state={state} unread={unread} job={job} />;
  }

  const failed = state === "failed" && !stopped;

  const ending: { readonly icon: IconName; readonly label: string } = stopped
    ? { icon: "circle-ban", label: "Stopped" }
    : failed
      ? { icon: "circle-x", label: "Failed" }
      : { icon: "circle-check", label: "Done" };

  return (
    <span
      {...props(failed && intent.danger, styles.slot, failed ? styles.secondary : styles.quiet)}
    >
      <Icon name={ending.icon} size="sm" label={ending.label} />
    </span>
  );
}

function pillCounts(tasks: readonly Task[]): string {
  const going = tasks.filter((task) => !taskEnded(task.state)).length;
  const failed = tasks.filter((task) => task.state === "failed").length;
  const done = tasks.length - going - failed;

  return [
    `${String(going)} active`,
    ...(done === 0 ? [] : [`${String(done)} ${taskLabel("done").toLowerCase()}`]),
    ...(failed === 0 ? [] : [`${String(failed)} ${taskLabel("failed").toLowerCase()}`]),
  ].join(", ");
}

function ReleaseOnEmpty({
  root,
  onRelease,
}: {
  readonly root: RefObject<HTMLDivElement | null>;
  readonly onRelease: () => void;
}): null {
  const release = useEffectEvent(onRelease);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- unmounts before the emptied tray's pill is removed or its content turns inert
  useLayoutEffect(
    () => () => {
      if (root.current?.contains(document.activeElement) === true) release();
    },
    [root],
  );

  return null;
}

function TaskList<T extends Task>({
  parent,
  tasks,
  noun,
  label,
  stop,
  opens,
  onOpen,
}: {
  readonly parent: IdChat;
  readonly tasks: readonly T[];
  readonly noun: string;
  readonly label: (task: T) => string;
  readonly stop: StopTasks<T["id"]>;
  readonly opens: (task: T) => boolean;
  readonly onOpen: (task: T) => void;
}): ReactElement {
  const reduced = useReducedMotion() === true;
  const [armed, setArmed] = useState(false);
  const running = tasks.filter((task) => !taskEnded(task.state));
  const finished = tasks.filter((task) => taskEnded(task.state));
  const stoppable = running.filter((task) => task.live && !stop.stopping.has(task.id));
  const grouped = running.length >= BULK_MIN || finished.length >= BULK_MIN;
  const move = reduced ? { duration: 0 } : ({ type: "spring", duration: 0.3, bounce: 0 } as const);

  const clear = (ids: readonly T["id"][]): void =>
    chatTrays.act({ kind: "clear", parent, tasks: ids });

  const placed = (key: string, child: ReactNode): ReactElement => (
    <motion.div
      key={key}
      layout={reduced ? false : "position"}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ layout: move, opacity: { duration: 0.15 } }}
    >
      {child}
    </motion.div>
  );

  const row = (task: T): ReactElement => {
    const note = task.kind === "subagent" ? task.note : undefined;
    const content = (
      <>
        <Row.Leading>
          <TaskGlyph
            state={task.state}
            unread={task.kind === "child" && task.unread}
            job={task.kind === "job"}
            stopped={task.stopped}
          />
        </Row.Leading>
        <Row.Label xstyle={taskEnded(task.state) && styles.secondary}>
          {label(task)}
          {note !== undefined && <span {...props(styles.secondary)}>{` ${note}`}</span>}
        </Row.Label>
      </>
    );

    return placed(
      task.id,
      <Tray.Row interactive={opens(task)}>
        {opens(task) ? (
          <Row.Primary
            aria-label={`Open ${label(task)}`}
            title={label(task)}
            onClick={() => onOpen(task)}
          >
            {content}
          </Row.Primary>
        ) : (
          content
        )}
        {(task.live || taskEnded(task.state)) && (
          <Tray.RowActions>
            {task.live ? (
              <Button
                size="sm"
                variant="ghost"
                iconOnly
                icon="square"
                aria-label={`Stop ${label(task)}`}
                loading={stop.stopping.has(task.id)}
                onClick={() => stop.run([task.id])}
              />
            ) : (
              <Button
                size="sm"
                variant="ghost"
                iconOnly
                icon="eraser"
                aria-label={`Clear ${label(task)}`}
                onClick={() => clear([task.id])}
              />
            )}
          </Tray.RowActions>
        )}
      </Tray.Row>,
    );
  };

  const heading = (key: string, name: string, count: number, later: boolean, action: ReactNode) =>
    placed(
      key,
      <div {...props(text.sm, styles.section, later && styles.later)}>
        <span>{name}</span>
        <span {...props(styles.count)}>{String(count)}</span>
        <span {...props(styles.sectionAction)}>{action}</span>
      </div>,
    );

  const items = [
    ...(grouped && running.length > 0
      ? [
          heading(
            "running",
            "Running",
            running.length,
            false,
            running.filter((task) => task.live).length >= BULK_MIN && (
              <Button
                size="sm"
                variant={armed ? "solid" : "ghost"}
                tone={armed ? "danger" : undefined}
                loading={stoppable.length === 0}
                title={
                  armed
                    ? `Press again to stop ${String(stoppable.length)} ${noun}`
                    : `Stop all ${String(stoppable.length)} running ${noun}`
                }
                onClick={() => {
                  setArmed(!armed);

                  if (armed) stop.run(stoppable.map((task) => task.id));
                }}
                onBlur={() => setArmed(false)}
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || !armed) return;
                  event.preventDefault();
                  event.stopPropagation();
                  setArmed(false);
                }}
              >
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.span
                    key={armed ? "armed" : "idle"}
                    initial={{
                      opacity: 0,
                      y: reduced ? 0 : 4,
                      filter: reduced ? "blur(0px)" : "blur(2px)",
                    }}
                    animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                    exit={{
                      opacity: 0,
                      y: reduced ? 0 : -4,
                      filter: reduced ? "blur(0px)" : "blur(2px)",
                    }}
                    transition={{ type: "spring", duration: 0.25, bounce: 0 }}
                    {...props(styles.swap, styles.count)}
                  >
                    {armed ? `Stop ${String(stoppable.length)}?` : "Stop All"}
                  </motion.span>
                </AnimatePresence>
                <Icon name="square" size="sm" />
              </Button>
            ),
          ),
        ]
      : []),
    ...running.map(row),
    ...(grouped && finished.length > 0
      ? [
          heading(
            "finished",
            "Finished",
            finished.length,
            running.length > 0,
            finished.length >= BULK_MIN && (
              <Button size="sm" onClick={() => clear(finished.map((task) => task.id))}>
                Clear All
                <Icon name="eraser" size="sm" />
              </Button>
            ),
          ),
        ]
      : []),
    ...finished.map(row),
  ];

  return (
    <>
      <div role="status" {...props(srOnly)}>
        {stop.stopping.size > 0 && `Stopping ${String(stop.stopping.size)} ${noun}…`}
      </div>
      <Tray.List>
        <AnimatePresence initial={false} mode="popLayout">
          {items}
        </AnimatePresence>
      </Tray.List>
    </>
  );
}

export function TaskTray<T extends Task>({
  parent,
  icon,
  title,
  noun,
  tasks,
  label,
  stop,
  open,
  detail,
  notice,
  viewport,
  onOpen,
  onClose,
  opens = () => true,
  onPick,
  onRelease,
}: {
  readonly parent: IdChat;
  readonly icon: IconName;
  readonly title: string;
  readonly noun: { readonly one: string; readonly many: string };
  readonly tasks: readonly T[];
  readonly label: (task: T) => string;
  readonly stop: StopTasks<T["id"]>;
  readonly open: boolean;
  readonly detail?: {
    readonly id: T["id"];
    readonly title: string;
    readonly actions: ReactNode;
    readonly content: ReactNode;
  };
  readonly notice?: string;
  readonly viewport: HTMLElement | null;
  readonly onOpen: () => void;
  readonly onClose: () => void;
  readonly opens?: (task: T) => boolean;
  readonly onPick: (task: T) => void;
  readonly onRelease: () => void;
}): ReactElement {
  const root = useRef<HTMLDivElement | null>(null);
  const trayId = useId();
  const state = groupMark(tasks.map((task) => task.state));

  const attachRoot = (element: HTMLDivElement): (() => void) => {
    root.current = element;

    return () => {
      root.current = null;

      if (element.contains(document.activeElement)) onRelease();
    };
  };

  const close = (): void => {
    stop.reset();
    const focused = root.current?.contains(document.activeElement) === true;
    onClose();

    if (focused) onRelease();
  };

  return (
    <div ref={attachRoot} {...props(styles.root)}>
      {(tasks.length > 0 || detail !== undefined) && (
        <>
          <ReleaseOnEmpty root={root} onRelease={onRelease} />
          <Button
            variant="outline"
            pill
            size="sm"
            title={title}
            aria-description={`${title}, ${pillCounts(tasks)}`}
            aria-controls={trayId}
            aria-expanded={open}
            onClick={() => {
              if (open) {
                close();

                return;
              }

              stop.reset();
              onOpen();
            }}
          >
            <Icon name={icon} size="sm" label={title} />
            <span {...props(styles.pillCount)}>{String(tasks.length)}</span>
            {state !== "done" && (
              <span {...props(styles.pillMark)}>
                <TaskGlyph state={state} job={tasks.some((task) => task.kind === "job")} />
              </span>
            )}
          </Button>
        </>
      )}
      <Tray
        open={open}
        id={trayId}
        label={detail?.title ?? title}
        focusKey={detail === undefined ? "list" : "detail"}
        viewport={viewport}
        onClose={close}
        xstyle={detail !== undefined && styles.detail}
      >
        {detail === undefined ? (
          <TaskList
            parent={parent}
            tasks={tasks}
            noun={noun.many}
            label={label}
            stop={stop}
            opens={opens}
            onOpen={onPick}
          />
        ) : (
          <>
            <Tray.Header>
              <Button
                iconOnly
                icon="arrow-left"
                aria-label={`Back to ${noun.many}`}
                onClick={onOpen}
              />
              <Tray.Title title={detail.title}>{detail.title}</Tray.Title>
              {tasks.some((task) => task.id === detail.id && task.live) && (
                <Button
                  iconOnly
                  icon="square"
                  aria-label={`Stop ${detail.title}`}
                  loading={stop.stopping.has(detail.id)}
                  onClick={() => stop.run([detail.id])}
                />
              )}
              {detail.actions}
              <Button iconOnly icon="close" aria-label={`Close ${noun.many}`} onClick={close} />
            </Tray.Header>
            {detail.content}
          </>
        )}
        {(notice !== undefined || stop.failed) && (
          <Tray.Card>
            {notice !== undefined && <Tray.Status role="status">{notice}</Tray.Status>}
            {stop.failed && (
              <Tray.Status role="alert">Couldn’t stop the {noun.one}. Try again.</Tray.Status>
            )}
          </Tray.Card>
        )}
      </Tray>
    </div>
  );
}
