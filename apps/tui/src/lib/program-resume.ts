import { createHash } from "node:crypto";

/** https://www.superlogical.com/rex/docs/build/program-resume */

export type ResumeReport =
  | { readonly kind: "command"; readonly argv: readonly string[]; readonly cwd: string | null }
  | { readonly kind: "clear" };

export interface ResumeStamp {
  readonly pid: number;
  readonly time: number;
  readonly token: string;
  readonly windows: boolean;
}

export interface Relaunch {
  readonly cwd: string;
  readonly home: string | null;
  /** The saved server's name, which outlives a change of its address. */
  readonly host: string | null;
  readonly hostUrl: string | null;
}

export const TOKEN_VARIABLE = "OSC7577_TOKEN";

const OSC = "\u001B]7577;";

const ST = "\u001B\\";

const MAX_BYTES = 2048;

const MAX_ARGV = 64;

const CONTROL_CHARACTER = /\p{Cc}/u;

export function takeResumeToken(env: Record<string, string | undefined>): string | null {
  const token = env[TOKEN_VARIABLE];
  delete env[TOKEN_VARIABLE];

  return token === undefined || token === "" ? null : token;
}

export function resumeCommand(relaunch: Relaunch, chat: string | null): ResumeReport {
  return {
    kind: "command",
    argv: [
      "nyte",
      ...(chat === null ? [] : ["--chat", chat]),
      ...(relaunch.home === null ? [] : ["--home", relaunch.home]),
      ...(relaunch.host !== null
        ? ["--host", relaunch.host]
        : relaunch.hostUrl === null
          ? []
          : ["--host-url", relaunch.hostUrl]),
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
