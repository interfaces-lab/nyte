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
import { taskLabel, TaskMark } from "../components/task-mark.tsx";
import type { TaskState } from "../components/task-mark.tsx";
import { tray } from "../theme/schema.stylex.ts";
import { Tray } from "./tray.tsx";

const BULK_MIN = 2;

export interface ChildTask {
  readonly kind: "child";
  readonly id: IdChat;
  readonly title: string;
  readonly state: TaskState;
  readonly live: boolean;
  readonly unread?: boolean;
}

export interface JobTask {
  readonly kind: "job";
  readonly id: string;
  readonly title: string;
  readonly state: TaskState;
  readonly live: boolean;
  readonly stopped?: boolean;
}

export type TrayTask = ChildTask | JobTask;

export function taskEnded(state: TaskState): boolean {
  return state === "done" || state === "failed";
}

const STATE_PRIORITY: Record<TaskState, number> = {
  waiting: 0,
  retrying: 1,
  working: 2,
  background: 3,
  failed: 4,
  done: 5,
};

export function groupMark(states: readonly TaskState[]): TaskState {
  let best: TaskState = "done";

  for (const state of states) {
    if (STATE_PRIORITY[state] < STATE_PRIORITY[best]) best = state;
  }

  return best;
}

function taskRank(state: TaskState): number {
  if (state === "waiting") return 0;

  return taskEnded(state) ? 2 : 1;
}

export function trayTasks<T extends TrayTask>(
  tasks: readonly T[],
  cleared: ReadonlySet<string>,
): readonly T[] {
  return tasks
    .flatMap((task, index) =>
      taskEnded(task.state) && cleared.has(task.id) ? [] : [{ task, index }],
    )
    .toSorted(
      (left, right) =>
        taskRank(left.task.state) - taskRank(right.task.state) || right.index - left.index,
    )
    .map((entry) => entry.task);
}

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

export interface StopTasksHandle<Id extends string> {
  readonly stopping: ReadonlySet<string>;
  readonly run: (ids: readonly Id[]) => void;
  readonly failed: boolean;
  readonly reset: () => void;
}

export function useStopTasks<Id extends string>(
  stopOne: (id: Id) => Promise<unknown>,
): StopTasksHandle<Id> {
  const [stopping, setStopping] = useState<ReadonlySet<string>>(() => new Set());
  const [failed, setFailed] = useState(false);

  const run = (ids: readonly Id[]): void => {
    if (ids.length === 0) return;
    setFailed(false);
    setStopping((current) => new Set([...current, ...ids]));

    void Promise.all(ids.map(stopOne))
      .catch(() => {
        setFailed(true);
      })
      .finally(() => {
        setStopping(
          (current) => new Set([...current].filter((id) => !ids.some((one) => one === id))),
        );
      });
  };

  return {
    stopping,
    run,
    failed,
    reset: () => setFailed(false),
  };
}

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

function pillCounts(tasks: readonly TrayTask[]): string {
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

function TaskList<T extends TrayTask>({
  tasks,
  noun,
  label,
  stop,
  unreadIds,
  onClear,
  onOpen,
}: {
  readonly tasks: readonly T[];
  readonly noun: string;
  readonly label: (task: T) => string;
  readonly stop: StopTasksHandle<T["id"]>;
  readonly unreadIds?: ReadonlySet<string>;
  readonly onClear: (ids: readonly T["id"][]) => void;
  readonly onOpen: (task: T) => void;
}): ReactElement {
  const reduced = useReducedMotion() === true;
  const [armed, setArmed] = useState(false);
  const running = tasks.filter((task) => !taskEnded(task.state));
  const finished = tasks.filter((task) => taskEnded(task.state));
  const stoppable = running.filter((task) => task.live && !stop.stopping.has(task.id));
  const grouped = running.length >= BULK_MIN || finished.length >= BULK_MIN;
  const move = reduced ? { duration: 0 } : ({ type: "spring", duration: 0.3, bounce: 0 } as const);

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

  const row = (task: T): ReactElement =>
    placed(
      task.id,
      <Tray.Row>
        <Row.Primary
          aria-label={`Open ${label(task)}`}
          title={label(task)}
          onClick={() => onOpen(task)}
        >
          <Row.Leading>
            <TaskGlyph
              state={task.state}
              unread={
                task.kind === "child" &&
                (task.unread === true || unreadIds?.has(task.id) === true)
              }
              job={task.kind === "job"}
              stopped={task.kind === "job" && task.stopped === true}
            />
          </Row.Leading>
          <Row.Label xstyle={taskEnded(task.state) && styles.secondary}>{label(task)}</Row.Label>
        </Row.Primary>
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
                onClick={() => onClear([task.id])}
              />
            )}
          </Tray.RowActions>
        )}
      </Tray.Row>,
    );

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
              <Button size="sm" onClick={() => onClear(finished.map((task) => task.id))}>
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

/**
 * A pill that counts a chat's background tasks and opens them in a tray. Closing the tray, or
 * emptying it, hands focus held inside it to `onRelease`.
 */
export function TaskTray<T extends TrayTask>({
  icon,
  title,
  noun,
  tasks,
  label,
  stop,
  open,
  detail,
  notice,
  unreadIds,
  viewport = null,
  onClear,
  onOpen,
  onClose,
  onPick,
  onRelease,
}: {
  readonly icon: IconName;
  readonly title: string;
  readonly noun: { readonly one: string; readonly many: string };
  readonly tasks: readonly T[];
  readonly label: (task: T) => string;
  readonly stop: StopTasksHandle<T["id"]>;
  readonly open: boolean;
  /** One task shown in place of the list, under a header that leads back to it. */
  readonly detail?: {
    readonly id: T["id"];
    readonly title: string;
    readonly actions: ReactNode;
    readonly content: ReactNode;
  };
  readonly notice?: string;
  readonly unreadIds?: ReadonlySet<string>;
  readonly viewport?: HTMLElement | null;
  readonly onClear?: (ids: readonly T["id"][]) => void;
  readonly onOpen: () => void;
  readonly onClose: () => void;
  readonly onPick: (task: T) => void;
  readonly onRelease?: () => void;
}): ReactElement {
  const root = useRef<HTMLDivElement | null>(null);
  const trayId = useId();
  const [localCleared, setLocalCleared] = useState<ReadonlySet<string>>(() => new Set());
  const visibleTasks = onClear !== undefined ? tasks : trayTasks(tasks, localCleared);
  const state = groupMark(visibleTasks.map((task) => task.state));
  const releaseFocus = onRelease ?? (() => undefined);

  const handleClear = (ids: readonly T["id"][]): void => {
    if (onClear !== undefined) {
      onClear(ids);

      return;
    }

    setLocalCleared((current) => new Set([...current, ...ids]));
  };

  const attachRoot = (element: HTMLDivElement | null): (() => void) | undefined => {
    if (element === null) return undefined;
    root.current = element;

    return () => {
      root.current = null;

      if (element.contains(document.activeElement)) releaseFocus();
    };
  };

  const close = (): void => {
    stop.reset();
    const focused = root.current?.contains(document.activeElement) === true;
    onClose();

    if (focused) releaseFocus();
  };

  return (
    <div ref={attachRoot} {...props(styles.root)}>
      {(visibleTasks.length > 0 || detail !== undefined) && (
        <>
          <ReleaseOnEmpty root={root} onRelease={releaseFocus} />
          <Button
            variant="outline"
            pill
            size="sm"
            title={title}
            aria-description={`${title}, ${pillCounts(visibleTasks)}`}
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
            <span {...props(styles.pillCount)}>{String(visibleTasks.length)}</span>
            {state !== "done" && (
              <span {...props(styles.pillMark)}>
                <TaskGlyph state={state} job={visibleTasks.some((task) => task.kind === "job")} />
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
            tasks={visibleTasks}
            noun={noun.many}
            label={label}
            stop={stop}
            unreadIds={unreadIds}
            onClear={handleClear}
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
              {visibleTasks.some((task) => task.id === detail.id && task.live) && (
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

export { TaskTray as TaskListTray };
