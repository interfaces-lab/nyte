import { Button } from "@nyte-ai/ui/button";
import type { IconName } from "@nyte-ai/ui/icon";
import { Loader } from "@nyte-ai/ui/loader";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { Toolbar } from "@nyte-ai/ui/toolbar";
import { props } from "@stylexjs/stylex";
import { useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { takesQuestions, underDebugger } from "./debug-program.ts";
import type { DebugProgram, DebugProgramState } from "./debug-program.ts";
import { endLook, programLabel, programLabelNow, programNotes, targetLabel } from "./debug-text.ts";
import { SendStopButton } from "./debug-view.tsx";
import { useDebugger } from "./debugger.ts";
import type { Debugger, DebuggerState, ShownProgram } from "./debugger.ts";
import { debugStyles as styles } from "./debug-panel.stylex.ts";
import { CallStack } from "./debug-stack.tsx";
import { Variables } from "./debug-values.tsx";
import { Output } from "./debug-output.tsx";
import { BreakpointList } from "./debug-breakpoints.tsx";
import { MissingAdapter, Programs } from "./debug-programs.tsx";
import { FOCUS_PANEL } from "./keep-focus.ts";

interface DebugPanelProps {
  readonly activePath: string | null;
  readonly onSelect: (path: string, line: number) => void;
  readonly onClose: () => void;
}

const NO_PROGRAM = { subscribe: () => () => undefined, get: () => undefined };

export function DebugPanel({
  activePath,
  onSelect,
  onClose,
}: DebugPanelProps): ReactElement | null {
  const { debug, state } = useDebugger();
  const { shown, launching } = state;
  const held: Pick<DebugProgram, "subscribe" | "get"> | typeof NO_PROGRAM =
    shown?.program ?? NO_PROGRAM;
  const program = useSyncExternalStore<DebugProgramState | undefined>(held.subscribe, held.get);

  if (debug === null) return null;
  const busy =
    launching?.phase === "starting" ||
    program?.session.status === "starting" ||
    (shown?.ending === true && program !== undefined && underDebugger(program));

  return (
    <section aria-label="Debug" {...FOCUS_PANEL} {...props(styles.root, hairline.blockStart)}>
      <header {...props(styles.header, hairline.blockEnd)}>
        <div {...props(styles.headerStart)}>
          <span {...props(text.sm, styles.heading)}>Debug</span>
          <Summary state={state} program={program} busy={busy} />
        </div>
        <div {...props(styles.actions)}>
          {shown !== undefined && program !== undefined && (
            <ProgramActions debug={debug} shown={shown} state={program} />
          )}
          {shown === undefined && launching?.phase === "starting" && (
            <Button size="sm" icon="square" onClick={() => void debug.end()}>
              Stop
            </Button>
          )}
          {program === undefined && launching?.phase !== "starting" && state.last !== undefined && (
            <Button size="sm" icon="refresh" onClick={() => void debug.again()}>
              Debug Again
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            iconOnly
            icon="chevron-down"
            aria-label="Hide Debug"
            onClick={onClose}
          />
        </div>
      </header>

      {shown !== undefined && program !== undefined ? (
        <ProgramBody debug={debug} shown={shown} state={program} onSelect={onSelect} />
      ) : (
        <div {...props(styles.idle)}>
          {launching?.phase === "failed" && launching.missing === undefined && (
            <p role="alert" {...props(text.sm, styles.note, hairline.blockEnd)}>
              {launching.why}
            </p>
          )}
          <MissingAdapter debug={debug} state={state} activePath={activePath} />
          {launching === undefined && state.sessions.length === 0 && (
            <p {...props(text.sm, styles.empty)}>
              No program is being debugged. Nothing starts until you debug a test or a file.
            </p>
          )}
          <Programs debug={debug} state={state} />
          <BreakpointList debug={debug} onSelect={onSelect} open />
        </div>
      )}
    </section>
  );
}

function Summary({
  state,
  program,
  busy,
}: {
  readonly state: DebuggerState;
  readonly program: DebugProgramState | undefined;
  readonly busy: boolean;
}): ReactElement | null {
  const { shown, launching, titles } = state;
  const label =
    shown !== undefined && program !== undefined
      ? programLabel(program.session, shown.target, titles)
      : launching === undefined
        ? undefined
        : targetLabel(launching.target);

  if (label === undefined) return null;
  const look =
    program === undefined
      ? launching?.phase === "failed"
        ? "danger"
        : undefined
      : endLook(program);
  const now =
    program === undefined
      ? launching?.phase === "failed"
        ? launching.missing === undefined
          ? "Didn’t start"
          : "Not installed"
        : "Starting…"
      : shown?.ending === true && underDebugger(program)
        ? "Ending…"
        : programLabelNow(program, shown?.ending === true);

  return (
    <span role="status" {...props(text.sm, styles.summary)}>
      {busy && <Loader />}
      <span {...props(styles.program, truncate)}>{label}</span>
      <span
        {...props(
          look !== undefined && intent[look],
          look === undefined ? styles.now : styles.bad,
          truncate,
        )}
      >
        {now}
      </span>
    </span>
  );
}

interface Action {
  readonly label: string;
  readonly keys?: string;
  readonly icon: IconName;
  readonly run: () => void;
  readonly on: boolean;
}

function ProgramActions({
  debug,
  shown,
  state,
}: {
  readonly debug: Debugger;
  readonly shown: ShownProgram;
  readonly state: DebugProgramState;
}): ReactElement {
  const { program } = shown;
  const live = underDebugger(state) && !shown.ending;
  const stopped = takesQuestions(state);
  const actions: readonly Action[] = [
    state.stop === undefined
      ? {
          label: "Pause",
          icon: "pause",
          run: () => void program.pause(),
          on: live && !state.away && state.session.status === "running",
        }
      : {
          label: "Continue",
          keys: "F5",
          icon: "play",
          run: () => void program.move("continue"),
          on: stopped,
        },
    {
      label: "Step Over",
      keys: "F10",
      icon: "step-over",
      run: () => void program.move("next"),
      on: stopped,
    },
    {
      label: "Step Into",
      keys: "F11 or ⌘;",
      icon: "step-into",
      run: () => void program.move("step_in"),
      on: stopped,
    },
    {
      label: "Step Out",
      keys: "⇧F11 or ⇧⌘;",
      icon: "step-out",
      run: () => void program.move("step_out"),
      on: stopped,
    },
    ...(shown.target === undefined
      ? []
      : [
          {
            label: "Restart",
            icon: "refresh" as const,
            run: () => void debug.again(),
            on: !state.away,
          },
        ]),
    {
      label: "Stop",
      keys: "⇧F5",
      icon: "square",
      run: () => void debug.end(),
      on: live && !state.away,
    },
  ];

  return (
    <>
      {state.stop !== undefined && underDebugger(state) && <SendStopButton stop={state.stop} />}
      {live ? (
        <Toolbar.Root aria-label="Program">
          {actions.map(({ label, keys, icon, run, on }) => (
            <Toolbar.Button
              key={label}
              size="sm"
              variant="ghost"
              iconOnly
              icon={icon}
              aria-label={label}
              title={keys === undefined ? label : `${label} (${keys})`}
              disabled={!on}
              onClick={run}
            />
          ))}
        </Toolbar.Root>
      ) : (
        shown.target !== undefined && (
          <Button size="sm" icon="refresh" onClick={() => void debug.again()}>
            Debug Again
          </Button>
        )
      )}
      {(!shown.own || !live) && (
        <Button size="sm" variant="ghost" onClick={() => debug.close()}>
          {live ? "Leave Program" : "Clear"}
        </Button>
      )}
    </>
  );
}

function ProgramBody({
  debug,
  shown,
  state,
  onSelect,
}: {
  readonly debug: Debugger;
  readonly shown: ShownProgram;
  readonly state: DebugProgramState;
  readonly onSelect: DebugPanelProps["onSelect"];
}): ReactElement {
  const held = useDebugger().state;
  const { stop, session } = state;
  const { breakpoints } = useSyncExternalStore(debug.breakpoints.subscribe, debug.breakpoints.get);
  const stopped = stop !== undefined && underDebugger(state);
  const aside =
    stopped ||
    (underDebugger(state) && session.status !== "starting") ||
    breakpoints.length > 0 ||
    held.sessions.some((other) => other.id !== shown.program.id);
  const notes = programNotes({
    state,
    own: shown.own,
    handed: shown.handed === true,
    unsaved: shown.unsaved,
    changed: held.changed,
    breakpoints: breakpoints.map((breakpoint) => ({
      breakpoint,
      status: held.statuses.get(breakpoint.id) ?? { state: "set" as const },
    })),
  });

  return (
    <>
      {stopped && stop.message !== undefined && (
        <p role="alert" {...props(intent.danger, styles.message, hairline.blockEnd)}>
          {stop.message}
        </p>
      )}
      {session.chat !== undefined && underDebugger(state) && (
        <p role="note" {...props(text.sm, styles.note, truncate, hairline.blockEnd)}>
          A chat’s program, with the chat’s breakpoints. If you move or end it, the chat is told
          before its next command does anything.
        </p>
      )}
      {notes.length > 0 && (
        <div {...props(styles.notes, stopped && styles.notesBrief, hairline.blockEnd)}>
          {notes.map((note) => (
            <p
              key={note}
              role="note"
              title={note}
              {...props(text.sm, styles.noteLine, stopped && truncate)}
            >
              {note}
            </p>
          ))}
        </div>
      )}
      <div aria-busy={state.moving} {...props(styles.columns)}>
        {aside && (
          <div {...props(styles.column, styles.side)}>
            {stopped && <CallStack debug={debug} shown={shown} state={state} onSelect={onSelect} />}
            <Programs debug={debug} state={held} />
            <BreakpointList
              debug={debug}
              onSelect={onSelect}
              key={stopped ? "stopped" : "running"}
              open={!stopped}
            />
          </div>
        )}
        {stopped && (
          <div {...props(styles.column, styles.middle, hairline.inlineStart)}>
            <Variables debug={debug} program={shown.program} state={state} />
          </div>
        )}
        <div {...props(styles.column, styles.last, aside && hairline.inlineStart)}>
          <Output
            program={shown.program}
            state={state}
            onSelect={(path, line) => {
              const here = debug.pathHere(session, path);

              if (here !== undefined) onSelect(here, debug.lineNow(here, line) ?? line);
            }}
          />
        </div>
      </div>
    </>
  );
}
