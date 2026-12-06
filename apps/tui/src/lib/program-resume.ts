import { createHash } from "node:crypto";

/**
 * The program side of the Program Resume Protocol, OSC 7577, revision 0.6:
 * https://www.superlogical.com/rex/docs/build/program-resume
 *
 * A report tells the terminal the command that brings this program back after the
 * terminal restarts. The terminal runs it later, in a fresh environment, any number of times.
 */

export type ResumeReport =
  | { readonly kind: "command"; readonly argv: readonly string[]; readonly cwd: string | null }
  | { readonly kind: "clear" };

export interface ResumeStamp {
  readonly pid: number;
  /** Seconds since the Unix epoch, read when the report is built. A saved report is never sent again. */
  readonly time: number;
  readonly token: string;
  /** Whether paths follow Windows rules, where `C:\code` is absolute and `\code` isn't. */
  readonly windows: boolean;
}

/**
 * How this process was started, as far as its resume command has to repeat it.
 * The command runs later in a fresh environment, so the server it reaches is
 * named in full: a home that came from `NYTE_HOME` is carried as `--home`.
 */
export interface Relaunch {
  readonly cwd: string;
  /** The Nyte home, when it isn't the default one. */
  readonly home: string | null;
  /** The server on the tailnet the TUI is attached to. */
  readonly hostUrl: string | null;
}

export const TOKEN_VARIABLE = "OSC7577_TOKEN";

const OSC = "\u001B]7577;";

const ST = "\u001B\\";

const MAX_BYTES = 2048;

const MAX_ARGV = 64;

const CONTROL_CHARACTER = /\p{Cc}/u;

/**
 * Takes the terminal's token out of the environment. Nothing this process starts
 * inherits it afterwards, so a shell command, an editor or a sandboxed tool can't
 * register a command that the terminal later runs with the user's rights.
 * Call it before anything is spawned.
 */
export function takeResumeToken(env: Record<string, string | undefined>): string | null {
  const token = env[TOKEN_VARIABLE];
  delete env[TOKEN_VARIABLE];

  return token === undefined || token === "" ? null : token;
}

/**
 * The command that reopens a chat, or the app on a new chat when there is none yet.
 * `--chat` and its ID are two arguments, as the other agents report theirs,
 * so a terminal's rule can match the ID on its own.
 */
export function resumeCommand(relaunch: Relaunch, chat: string | null): ResumeReport {
  return {
    kind: "command",
    argv: [
      "nyte",
      ...(chat === null ? [] : ["--chat", chat]),
      ...(relaunch.home === null ? [] : ["--home", relaunch.home]),
      ...(relaunch.hostUrl === null ? [] : ["--host-url", relaunch.hostUrl]),
    ],
    cwd: relaunch.cwd,
  };
}

export function sameResume(a: ResumeReport | null, b: ResumeReport | null): boolean {
  if (a === null || b === null) return a === b;

  if (a.kind === "clear" || b.kind === "clear") return a.kind === b.kind;

  return (
    a.cwd === b.cwd &&
    a.argv.length === b.argv.length &&
    a.argv.every((argument, index) => argument === b.argv[index])
  );
}

/**
 * One report, or null for a command the protocol can't carry: an argument with a
 * control character, a relative path, or a report past the size every terminal accepts.
 * The caller sends `clear` then, so the terminal doesn't resume the command before it.
 */
export function encodeResume(report: ResumeReport, stamp: ResumeStamp): string | null {
  const keys = report.kind === "clear" ? "clear=1" : commandKeys(report, stamp.windows);

  if (keys === null) return null;
  const body = `pid=${stamp.pid}:time=${stamp.time}:${keys}`;
  // WARNING: the spec's mac is a plain SHA-256 with the token last, not an HMAC. A terminal ignores anything else.
  const mac = createHash("sha256").update(`${body}:${stamp.token}`).digest("hex");
  const sequence = `${OSC}${body}:mac=${mac}${ST}`;

  return Buffer.byteLength(sequence) > MAX_BYTES ? null : sequence;
}

function commandKeys(
  report: Extract<ResumeReport, { readonly kind: "command" }>,
  windows: boolean,
): string | null {
  const [program] = report.argv;

  if (program === undefined || report.argv.length > MAX_ARGV) return null;

  const bareName = program !== "" && !program.startsWith("-") && !/[\\/]|^[A-Za-z]:/u.test(program);

  if (!report.argv.every(reportable) || !(rooted(program, windows) || bareName)) {
    return null;
  }
  const argv = `argv=${report.argv.map(base64).join(",")}`;

  if (report.cwd === null) return argv;

  if (!reportable(report.cwd) || !rooted(report.cwd, windows)) return null;

  return `${argv}:cwd=${base64(report.cwd)}`;
}

function reportable(text: string): boolean {
  return text.isWellFormed() && !CONTROL_CHARACTER.test(text);
}

function rooted(path: string, windows: boolean): boolean {
  return windows ? /^[A-Za-z]:[\\/]|^\\\\[^\\/]+[\\/][^\\/]+/u.test(path) : path.startsWith("/");
}

function base64(text: string): string {
  return Buffer.from(text).toString("base64");
}
