import type { ActivityKind } from "@nyte-ai/sdk/server";

/**
 * The program side of the Program Status Protocol, OSC 7501, revision 0.4:
 * https://www.superlogical.com/rex/docs/build/program-status
 *
 * A report replaces its record whole, so every report repeats `app` and `title`.
 */

export type ProgramState =
  | { readonly state: "idle" | "working" | "done" | "error"; readonly msg: string }
  | {
      readonly state: "blocked";
      readonly kind: BlockedKind;
      readonly msg: string;
    };

type BlockedKind = "permission" | "question" | "auth";

export type ProgramStatus = ProgramState & {
  readonly title: string | null;
  /**
   * The Nyte server whose chat this reports, sent as `server=`. Other terminals ignore the key.
   * A terminal of that server leaves the report out, since it already lists the chat's asks.
   */
  readonly server: string | null;
};

interface RunFacts {
  readonly running: boolean;
  /** The step the run is on, which `msg` says while it works. */
  readonly doing: string | null;
  readonly last: {
    readonly end: "completed" | "failed" | "stopped";
    readonly failure: string | null;
    readonly seen: boolean;
  } | null;
}

const OSC = "\u001B]7501;";

const ST = "\u001B\\";

const APP = "nyte";

const TITLE_MAX_BYTES = 192;

const MSG_MAX_BYTES = 2048;

const CONTROL_CHARACTERS = /\p{Cc}/gu;

export const CLEARED = `${OSC}state=clear${ST}`;

/**
 * Reads a run's state as the protocol reports it. A running run says the step it is on, or
 * "Working". A stopped run reads as idle, since the spec reports `idle` when the user interrupts.
 */
export function readProgramStatus(run: RunFacts): ProgramState {
  if (run.running) {
    return {
      state: "working",
      msg: run.doing === null || run.doing === "" ? "Working" : run.doing,
    };
  }

  if (run.last?.end === "failed") {
    return { state: "error", msg: run.last.failure ?? "Failed" };
  }

  if (run.last?.end === "completed" && !run.last.seen) return { state: "done", msg: "Finished" };

  return { state: "idle", msg: "Ready" };
}

/** Names what a blocked activity waits for in the protocol's words. A secret it asks for is `auth`. */
export function blockedKind(kind: ActivityKind | undefined): BlockedKind {
  return kind === "secret" ? "auth" : (kind ?? "question");
}

/**
 * A terminal discards a whole report whose text holds a control character or passes
 * a limit, so `title` and `msg` are folded to one line and cut to fit first.
 */
export function encode(status: ProgramStatus): string {
  const title = status.title === null ? undefined : base64Within(status.title, TITLE_MAX_BYTES);
  const msg = base64Within(status.msg, MSG_MAX_BYTES);

  const pairs = [
    `state=${status.state}`,
    ...(status.state === "blocked" ? [`kind=${status.kind}`] : []),
    `app=${APP}`,
    ...(title === undefined ? [] : [`title=${title}`]),
    ...(msg === undefined ? [] : [`msg=${msg}`]),
    ...(status.server === null ? [] : [`server=${status.server}`]),
  ];

  return `${OSC}${pairs.join(":")}${ST}`;
}

function base64Within(text: string, maxBytes: number): string | undefined {
  const clean = text.replaceAll(CONTROL_CHARACTERS, " ").replaceAll(/\s+/gu, " ").trim();

  if (clean === "") return undefined;

  if (Buffer.byteLength(clean) <= maxBytes) return Buffer.from(clean).toString("base64");
  const budget = maxBytes - Buffer.byteLength("…");
  let kept = "";
  let bytes = 0;

  for (const char of clean) {
    bytes += Buffer.byteLength(char);

    if (bytes > budget) break;
    kept += char;
  }

  return Buffer.from(`${kept}…`).toString("base64");
}
