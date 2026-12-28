import type { TestsDeclares, TestsFailure } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@nyte-ai/ui/context-menu";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconProps } from "@nyte-ai/ui/icon";
import { Loader } from "@nyte-ai/ui/loader";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { glyph, media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { toast, ToastProvider } from "@nyte-ai/ui/toast";
import { create, props, when } from "@stylexjs/stylex";
import { createContext, use, useState, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";
import { createPortal } from "react-dom";
import { errorMessage } from "../../shared/error-message.ts";
import { uncheckedNote } from "../language/engine.ts";
import { adapterFor } from "./breakpoints.ts";
import { SendStopContext } from "./debug-view.tsx";
import type { SendStop } from "./debug-view.tsx";
import { DebuggerContext, useDebugger } from "./debugger.ts";
import type { Debugger } from "./debugger.ts";
import { plural } from "./format.ts";
import { gutterSlot } from "../editing/gutter-slots.ts";
import { testControl } from "./test-marker.stylex.ts";
import { resultHolds, marksIn, TestRunsContext, testState, useTestRuns } from "./test-runs.ts";
import type { TestMark, TestRuns, TestState } from "./test-runs.ts";
import type { DocumentTests } from "./test-session.ts";
import { RunProblemsContext } from "./run-problems.ts";
import type { RunProblems } from "./run-problems.ts";

type SendFailure = (failure: TestsFailure) => Promise<void>;

const SendFailureContext = createContext<SendFailure | null>(null);

/** What the panes of a code window share: its toasts, the problems of runs, its tests and its debugger, with the ways to send a failure and a stop. */
export function CodeProviders({
  problems,
  runs,
  send,
  debug,
  sendStop,
  children,
}: {
  readonly problems: RunProblems;
  readonly runs: TestRuns;
  readonly send: SendFailure;
  readonly debug: Debugger;
  readonly sendStop: SendStop;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <ToastProvider>
      <TestRunsContext value={runs}>
        <SendFailureContext value={send}>
          <DebuggerContext value={debug}>
            <SendStopContext value={sendStop}>
              <RunProblemsContext value={problems}>{children}</RunProblemsContext>
            </SendStopContext>
          </DebuggerContext>
        </SendFailureContext>
      </TestRunsContext>
    </ToastProvider>
  );
}

const STATES: Readonly<
  Record<
    TestState,
    { readonly label: string; readonly icon?: IconProps; readonly scope?: keyof typeof intent }
  >
> = {
  passed: { label: "passed", icon: { name: "circle-check" }, scope: "success" },
  failed: { label: "failed", icon: { name: "circle-x", variant: "filled" }, scope: "danger" },
  skipped: { label: "skipped", icon: { name: "circle-ban" } },
  unread: {
    label: "not run",
    icon: { name: "triangle-alert", variant: "filled" },
    scope: "warning",
  },
  running: { label: "running" },
  waiting: { label: "waiting", icon: { name: "clock" } },
};

/** How a test went, as an icon. The label beside it says it in words. */
export function TestStateIcon({
  state,
  current = true,
}: {
  readonly state: TestState;
  readonly current?: boolean;
}): ReactElement {
  const { icon, scope } = STATES[state];

  return (
    <span
      aria-hidden="true"
      {...props(
        scope !== undefined && current && intent[scope],
        styles.state,
        scope !== undefined && current && styles.stateTinted,
      )}
    >
      {icon === undefined ? (
        <span {...props(styles.loading)}>
          <Loader />
        </span>
      ) : (
        <Icon {...icon} size="xs" />
      )}
    </span>
  );
}

function controlLabel(
  test: TestsDeclares,
  state: TestState | undefined,
  mark: TestMark | undefined,
  current: boolean,
): string {
  if (state === undefined) return `Run ${test.name}`;
  if (state === "running" || state === "waiting") {
    return `Stop ${test.name}, ${STATES[state].label}`;
  }

  return `Run ${test.name}, ${STATES[state].label}${current ? "" : ", out of date"}${mark?.why === undefined ? "" : `: ${mark.why}`}`;
}

function TestControl({
  path,
  test,
}: {
  readonly path: string;
  readonly test: TestsDeclares;
}): ReactElement | null {
  const { runs, state: held } = useTestRuns();
  const { debug, state: debugging } = useDebugger();

  if (runs === null) return null;
  const state = testState(held, path, test);
  const mark = marksIn(held, path).get(test.name);
  const current = mark === undefined || resultHolds(held, path, mark.version);
  const going = state === "running" || state === "waiting";
  const label = controlLabel(test, state, mark, current);
  const also = test.also === undefined ? "" : `\nAlso runs ${test.also.join(", ")}`;
  const start = (cover: boolean): void =>
    void runs.start({ path, test: { name: test.name, run: test.run }, cover });

  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <Button
            size="2xs"
            variant="ghost"
            iconOnly
            tabIndex={-1}
            aria-label={label}
            title={`${label}${also}`}
            onClick={() => (going ? runs.stop() : start(false))}
          >
            <span {...props(testControl, styles.faces)}>
              <span {...props(styles.face, styles.resting)}>
                {state === undefined ? (
                  <Icon name="play" size="xs" />
                ) : (
                  <TestStateIcon state={state} current={current} />
                )}
              </span>
              <span {...props(styles.face, styles.pointed)}>
                <Icon name={going ? "square" : "play"} size="xs" />
              </span>
            </span>
          </Button>
        }
      />
      <ContextMenuContent>
        <ContextMenuItem icon="play" onClick={() => start(false)}>
          Run Test
        </ContextMenuItem>
        <ContextMenuItem onClick={() => start(true)}>Run Test with Coverage</ContextMenuItem>
        {debug !== null &&
          adapterFor(debugging.adapters, path)?.launches.includes("test") === true && (
            <ContextMenuItem
              icon="bug"
              onClick={() =>
                void debug.launch({ kind: "test", path, test: { name: test.name, run: test.run } })
              }
            >
              Debug Test
            </ContextMenuItem>
          )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** A control in the gutter at each test in view, slotted into the editor's own line numbers. */
export function GutterTests({
  path,
  session,
}: {
  readonly path: string;
  readonly session: DocumentTests;
}): ReactElement | null {
  const { host, tests, drawn } = useSyncExternalStore(session.subscribe, session.get);

  if (host === undefined) return null;

  return createPortal(
    tests
      .filter((placed) => drawn.has(placed.line))
      .map(({ test, line }) => (
        <div key={`${String(line)}:${test.name}`} slot={gutterSlot("test", line)}>
          <TestControl path={path} test={test} />
        </div>
      )),
    host,
  );
}

/** The actions on all of a file's tests. Nothing for a file with none. */
export function FileTests({ path }: { readonly path: string }): ReactElement | null {
  const { runs, state } = useTestRuns();
  const file = state.files.get(path);

  if (runs === null || file === undefined) return null;
  const partial = uncheckedNote(file.answer);

  if (file.tests.length === 0 && partial === undefined) return null;
  const going = state.run?.phase === "running" && state.run.asked.path === path;

  return (
    <div role="group" aria-label="Tests in this file" {...props(styles.file)}>
      {going ? (
        <Button size="xs" icon="square" onClick={() => runs.stop()}>
          Stop Tests
        </Button>
      ) : (
        <>
          <Button
            size="xs"
            icon="play"
            title={`${plural(file.tests.length, "test")}${partial === undefined ? "" : `. ${partial}`}`}
            onClick={() => void runs.start({ path, cover: false })}
          >
            Run Tests
          </Button>
          <Button size="xs" onClick={() => void runs.start({ path, cover: true })}>
            Run with Coverage
          </Button>
        </>
      )}
    </div>
  );
}

/** Puts a failure in the docked chat as the owner's message, once. */
export function SendFailureButton({
  failure,
  size,
}: {
  readonly failure: TestsFailure;
  readonly size: "xs" | "sm";
}): ReactElement | null {
  const send = use(SendFailureContext);
  const { state } = useTestRuns();
  const [sending, setSending] = useState(false);

  if (send === null) return null;
  if (state.sent.has(failure)) {
    return (
      <span role="status" {...props(text.sm, styles.sent)}>
        Sent to agent
      </span>
    );
  }

  const sendIt = async (): Promise<void> => {
    setSending(true);

    try {
      await send(failure);
    } catch (cause: unknown) {
      toast.add({
        type: "error",
        title: "Couldn’t send the failure",
        description: errorMessage(cause),
      });
    }

    setSending(false);
  };

  return (
    <Button size={size} variant="ghost" loading={sending} onClick={() => void sendIt()}>
      Send to Agent
    </Button>
  );
}

/** What failed on a line, under it. */
export function FailureNotes({
  session,
  line,
}: {
  readonly session: DocumentTests;
  readonly line: number;
}): ReactElement | null {
  const { failures } = useSyncExternalStore(session.subscribe, session.get);
  const { runs, state } = useTestRuns();
  const found = failures.get(line);

  if (found === undefined || runs === null) return null;

  return (
    <div data-review-ui="" {...props(styles.notes)}>
      {found.map((failure, index) => {
        const current = resultHolds(state, failure.path, runs.version(failure));
        const name = failureName(failure);

        return (
          <div
            key={`${name}:${String(index)}`}
            role="group"
            aria-label={`${name}${current ? "" : ", out of date"}`}
            {...props(current && intent.danger, styles.note, hairline.ring)}
          >
            <div {...props(styles.head)}>
              <TestStateIcon state="failed" current={current} />
              <span {...props(text.sm, styles.name)}>{name}</span>
              {!current && <span {...props(text.sm, styles.quiet)}>Out of date</span>}
              <span {...props(styles.actions)}>
                <SendFailureButton failure={failure} size="xs" />
              </span>
            </div>
            <pre {...props(styles.message)}>{failure.message}</pre>
            {failure.cut !== undefined && (
              <span {...props(text.sm, styles.quiet)}>
                {plural(failure.cut, "more line")} not shown
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function failureName(failure: TestsFailure): string {
  switch (failure.kind) {
    case "test":
      return failure.name ?? "A test";
    case "build":
      return "Build failed";
    case "run":
      return "Failed outside any test";
    default: {
      const exhaustive: never = failure.kind;

      return exhaustive;
    }
  }
}

const styles = create({
  state: { display: "inline-flex", flexShrink: 0, color: role.contentTertiary },
  loading: {
    display: "grid",
    placeItems: "center",
    width: glyph.xs,
    height: glyph.xs,
    scale: "0.75",
  },
  stateTinted: { color: role.strokeAccent },
  faces: { display: "inline-grid", placeItems: "center" },
  face: { display: "inline-flex", gridArea: "1 / 1" },
  resting: {
    color: role.contentTertiary,
    visibility: {
      default: "visible",
      [when.ancestor(":hover", testControl)]: { default: "visible", [media.hover]: "hidden" },
    },
  },
  pointed: {
    color: role.contentPrimary,
    visibility: {
      default: "hidden",
      [when.ancestor(":hover", testControl)]: { default: "hidden", [media.hover]: "visible" },
    },
  },
  file: { display: "flex", alignItems: "center", gap: space.px, flexShrink: 0 },
  sent: { color: role.contentTertiary, whiteSpace: "nowrap" },
  notes: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1,
    paddingBlock: space.s1,
    paddingInlineStart: space.s2,
    paddingInlineEnd: space.s4,
    fontFamily: type.fontSans,
    whiteSpace: "normal",
  },
  note: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    gap: space.s0_5,
    maxWidth: 720,
    paddingBlock: space.s1,
    paddingInline: space.s2,
    borderRadius: radius.control,
    backgroundColor: role.fillTertiary,
  },
  head: { display: "flex", alignItems: "center", gap: space.s1_5, minWidth: 0 },
  name: {
    minWidth: 0,
    overflowWrap: "anywhere",
    color: role.contentPrimary,
    fontWeight: type.weightMedium,
  },
  quiet: { flexShrink: 0, color: role.contentTertiary },
  actions: { marginInlineStart: "auto", flexShrink: 0 },
  message: {
    margin: 0,
    maxHeight: 200,
    overflow: "auto",
    color: role.contentPrimary,
    fontFamily: type.fontMono,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    userSelect: "text",
  },
});
