import type { DebugRow, DebugSession, DebugStop, DebugVariable, IdChat } from "@nyte-ai/sdk/server";
import { breakpointDetail } from "./breakpoints.ts";
import type { Breakpoint } from "./breakpoints.ts";
import { knownFrames, VARIABLES, variableKey } from "./debug-program.ts";
import type { DebugProgramState, Inside } from "./debug-program.ts";
import type { BreakpointStatus, DebugTarget } from "./debugger.ts";
import { baseName, plural } from "./format.ts";

const SENT_VALUES = 40;

const SENT_FRAMES = 12;

export function targetLabel(target: DebugTarget): string {
  return target.test?.name ?? baseName(target.path);
}

function targetName(session: DebugSession): string {
  return session.target === "." ? baseName(session.folder) : baseName(session.target);
}

/** What a program is, and whose. */
export function programLabel(
  session: DebugSession,
  target: DebugTarget | undefined,
  titles: ReadonlyMap<IdChat, string>,
): string {
  const what = target === undefined ? targetName(session) : targetLabel(target);

  if (session.chat === undefined) return what;
  const title = titles.get(session.chat);

  return title === undefined || title === "" ? `${what}, from a chat` : `${what}, from “${title}”`;
}

export function placeLabel(path: string | undefined, line: number | undefined): string {
  if (path === undefined) return "no file";

  return `${baseName(path)}${line === undefined ? "" : `:${String(line)}`}`;
}

function stopLabel(stop: DebugStop): string {
  const inside = stop.function === undefined ? "" : ` in ${stop.function}`;

  return `Stopped at ${placeLabel(stop.path, stop.line)}${inside}, ${stop.reason}`;
}

/** How a session in the list is, in a few words. */
export function sessionLabel(session: DebugSession): string {
  if (session.stop !== undefined && session.status === "stopped") return stopLabel(session.stop);

  return session.status === "starting" ? "Starting" : "Running";
}

/** How a program is, in a line. One that ended says whether anything stopped it. */
export function programLabelNow(state: DebugProgramState, ended: boolean): string {
  const { session, stop, runningTo } = state;

  if (state.lost !== undefined) return "Lost";
  if (session.status === "ended") return endLabel(state, ended);
  if (stop !== undefined) return stopLabel(stop);
  if (session.status === "starting") return "Starting…";

  return runningTo === undefined
    ? "Running"
    : `Running to ${placeLabel(runningTo.path, runningTo.line)}`;
}

function endLabel({ session, stopped }: DebugProgramState, byOwner: boolean): string {
  const { end } = session;

  if (end === undefined) return "Ended";
  switch (end.why) {
    case "exited": {
      const code =
        end.code === undefined
          ? "Ended, exit code not known"
          : `Ended with exit code ${String(end.code)}`;

      return stopped ? code : `${code}, never stopped`;
    }
    case "stopped":
      if (byOwner) return "Ended by you";

      return session.chat === undefined ? "Ended in another window" : "Ended by its chat";
    case "refused":
      return "Didn’t start";
    case "failed":
      return "The debug adapter failed";
    case "idle":
      return "Ended, since nothing followed it";
    case "run_ended":
      return "Ended with its chat’s run";
    case "server_stopped":
      return "Ended with the Nyte server";
    case "asked":
    case "timeout":
      return "Ended with the command that started it";
    default: {
      const exhaustive: never = end.why;

      return exhaustive;
    }
  }
}

/** How an end is drawn: a program that failed, or one that nothing stopped, is no success. */
export function endLook({
  session,
  stopped,
  lost,
}: DebugProgramState): "danger" | "warning" | undefined {
  const { end } = session;

  if (lost !== undefined || end?.why === "refused" || end?.why === "failed") return "danger";

  return end?.why === "exited" && !stopped ? "warning" : undefined;
}

/** What is not as asked: breakpoints that did not bind, text the program does not run. */
export function programNotes(input: {
  readonly state: DebugProgramState;
  readonly own: boolean;
  /** It was a chat's until the chat's run ended. */
  readonly handed: boolean;
  readonly unsaved: readonly string[];
  readonly changed: readonly string[];
  readonly breakpoints: readonly {
    readonly breakpoint: Breakpoint;
    readonly status: BreakpointStatus;
  }[];
}): readonly string[] {
  const { state, own, handed, unsaved, changed, breakpoints } = input;
  const { session } = state;
  const notes: string[] = [];

  if (state.lost !== undefined) notes.push(state.lost);
  if (state.away) notes.push("The Nyte server is away. This is how the program was.");
  if (state.refused !== undefined) notes.push(sentence(state.refused));
  if (session.end?.message !== undefined) notes.push(sentence(session.end.message));
  if (handed && session.status !== "ended") {
    notes.push(
      own
        ? "Its chat’s run has ended. The program is yours now, and ends when this window closes."
        : "Its chat’s run has ended. The program is yours now.",
    );
  }
  if (state.stop?.unwound === true) {
    notes.push(
      "The error names this place. Its frames were gone when the program stopped, so there are no variables.",
    );
  }
  const waiting = state.stop?.waiting ?? 0;

  if (waiting > 0) {
    notes.push(
      `${plural(waiting, "more thread")} stopped after this one. Continue goes to the next.`,
    );
  }
  if (changed.length > 0) {
    notes.push(
      `${series(changed)} ${changed.length === 1 ? "has" : "have"} changed since the program started. It runs the text from before.`,
    );
  }
  if (unsaved.length > 0) notes.push(`Runs without the unsaved changes in ${series(unsaved)}.`);
  const unbound = own ? unboundNow(state, breakpoints) : unboundThere(session);

  if (unbound.length > 0) notes.push(`Not bound: ${series(unbound)}.`);

  return notes;
}

function unboundNow(
  state: DebugProgramState,
  breakpoints: readonly { readonly breakpoint: Breakpoint; readonly status: BreakpointStatus }[],
): readonly string[] {
  if (state.session.status === "ended") return unboundThere(state.session);

  return breakpoints
    .filter(({ status }) => status.state === "unbound")
    .map(
      ({ breakpoint, status }) =>
        `${placeLabel(breakpoint.path, breakpoint.line)} (${status.why ?? "no reason given"})`,
    );
}

function unboundThere(session: DebugSession): readonly string[] {
  if (session.status === "starting" || session.end?.why === "refused") return [];

  return (session.breakpoints ?? [])
    .filter((held) => !held.bound)
    .map((held) => `${placeLabel(held.path, held.line)} (${held.message ?? "no reason given"})`);
}

function series(parts: readonly string[]): string {
  const named = parts.slice(0, 3).join(", ");

  return parts.length > 3 ? `${named} and ${String(parts.length - 3)} more` : named;
}

function sentence(text: string): string {
  const said = text.replace(/^the /u, "The ");

  return /[.:?]$/u.test(said) ? said : `${said}.`;
}

/** A breakpoint's name for its control, with all its glyph shows. */
export function breakpointLabel(
  line: number,
  breakpoint: Breakpoint | undefined,
  status: BreakpointStatus | undefined,
): string {
  if (breakpoint === undefined) return `Set breakpoint on line ${String(line)}`;
  const kind = breakpoint.log === undefined ? "breakpoint" : "logpoint";
  const detail = breakpointDetail(breakpoint);

  return [
    `Clear ${kind} on line ${String(line)}`,
    detail === "" ? undefined : detail,
    statusLabel(status),
  ]
    .filter((part) => part !== undefined)
    .join(", ");
}

export function statusLabel(status: BreakpointStatus | undefined): string | undefined {
  if (status === undefined) return undefined;
  switch (status.state) {
    case "set":
      return undefined;
    case "bound":
      return "bound";
    case "moved":
      return `no code here, stops at line ${String(status.line ?? 0)}`;
    case "unbound":
      return `not bound: ${status.why ?? "no reason given"}`;
    case "disabled":
      return "disabled";
    default: {
      const exhaustive: never = status.state;

      return exhaustive;
    }
  }
}

function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

/** What a fetch of an adapter downloads: its size and where from. */
export function buildLabel(row: DebugRow): {
  readonly action: string;
  readonly detail: string;
} | null {
  if (row.build === undefined) return null;
  const { version, url, size } = row.build;
  const { host, pathname } = new URL(url);

  return {
    action: `Download ${row.name} (${megabytes(size)})`,
    detail: `This downloads ${row.name} ${version}, ${megabytes(size)}, from ${host}/${pathname.split("/").slice(1, 3).join("/")} into the Nyte home.`,
  };
}

/** The key a stop is marked as sent under. */
export function stopKey(session: DebugSession, stop: DebugStop): string {
  return `${session.id}:${String(stop.number ?? 0)}`;
}

function variableLines(
  parent: string,
  variables: readonly DebugVariable[],
  state: DebugProgramState,
  depth: number,
): readonly string[] {
  return variables.flatMap((held, index) => {
    const key = variableKey(parent, variables, index);
    const inside =
      held.ref === undefined || !state.expanded.has(key) ? undefined : state.insides.get(held.ref);

    return [
      `${"  ".repeat(depth)}${valueLine(held.name, held)}`,
      ...(inside?.kind === "listed" ? variableLines(key, inside.variables, state, depth + 1) : []),
    ];
  });
}

function valueLine(
  name: string,
  { type, value, cut }: { readonly type?: string; readonly value?: string; readonly cut?: number },
): string {
  const shown = type === undefined || value?.startsWith(type) === true ? "" : ` ${type}`;

  return `${name}${shown} = ${value ?? ""}${cut === undefined ? "" : `… +${String(cut)} bytes`}`;
}

/** The stop as the message that sends it to an agent: its place, its stack and the values shown. */
export function stopMessage(input: {
  readonly state: DebugProgramState;
  readonly stop: DebugStop;
  readonly target: DebugTarget | undefined;
  readonly changed: readonly string[];
}): string {
  const { state, stop, target, changed } = input;
  const { session, chosen } = state;
  const what = target === undefined ? targetName(session) : targetLabel(target);
  const at = (path: string | undefined, line: number | undefined): string =>
    path === undefined ? "" : ` ${path}${line === undefined ? "" : `:${String(line)}`}`;
  const lines = [
    `Under the debugger, ${what} is stopped in ${session.folder}:`,
    "",
    `${stop.reason} at${at(stop.path, stop.line)}${stop.function === undefined ? "" : ` in ${stop.function}`}`,
  ];

  if (stop.text !== undefined) lines.push(`  ${stop.text}`);
  if (stop.message !== undefined) lines.push(stop.message);
  const frames = knownFrames(state);
  const other =
    chosen.thread === stop.thread
      ? undefined
      : state.threads?.find((thread) => thread.id === chosen.thread);

  lines.push(
    "",
    other === undefined ? "Stack:" : `Stack of thread ${String(other.id)}, ${other.name}:`,
    ...frames
      .slice(0, SENT_FRAMES)
      .map((frame) => `  ${frame.function}${at(frame.path, frame.line)}`),
  );
  const more = frames.length - Math.min(frames.length, SENT_FRAMES) + state.framesMore;

  if (more > 0) lines.push(`  (${plural(more, "more frame")})`);
  const chosenFrame = frames.find((frame) => frame.index === chosen.frame);
  const elsewhere =
    chosenFrame !== undefined &&
    (other !== undefined || chosenFrame.index !== stop.frames[0]?.index);

  lines.push(...listed(state.variables, state, elsewhere ? chosenFrame.function : undefined));
  if (state.watched.size > 0) {
    lines.push(
      "",
      "Watched:",
      ...[...state.watched.values()].map((held) =>
        held.error === undefined
          ? `  ${valueLine(held.expression, held)}`
          : `  ${held.expression}: ${held.error}`,
      ),
    );
  }
  if (changed.length > 0) {
    lines.push(
      "",
      `${series(changed)} changed since the program started. It runs the text from before.`,
    );
  }

  return lines.join("\n");
}

function listed(
  variables: Inside,
  state: DebugProgramState,
  frame: string | undefined,
): readonly string[] {
  if (variables.kind !== "listed" || variables.variables.length === 0) return [];
  const all = variableLines(VARIABLES, variables.variables, state, 1);
  const cut = Math.max(0, all.length - SENT_VALUES) + variables.cut;

  return [
    "",
    frame === undefined ? "Variables:" : `Variables of ${frame}:`,
    ...all.slice(0, SENT_VALUES),
    ...(cut > 0 ? [`  (${plural(cut, "more variable")})`] : []),
  ];
}
