import { spread } from "./window-report.ts";
import type { ProbeData, Spread, WindowRecord } from "./window-report.ts";

export interface ChildRecord {
  readonly command: string;
  readonly started: number;
  readonly ended?: number;
}

export interface LaunchMarks {
  readonly script: number;
  readonly ready?: number;
  readonly children: readonly ChildRecord[];
}

/** A frame on the page's connection to the server: `at`, its tag, its call's number and its method. */
export type SocketFrame = readonly [at: number, tag: number, id: number, method?: string];

export interface LaunchSeen {
  readonly spawned: number;
  readonly marks: LaunchMarks;
  readonly record: WindowRecord;
  readonly probe: ProbeData;
  readonly opened?: number;
  readonly frames: readonly SocketFrame[];
  readonly log: string;
  readonly answers?: number;
}

const REQUEST = 1;

const REPLIES = new Set([3, 4, 6, 9]);

const LOGGED = [
  ["server process", "nyte server is starting"],
  ["login shell read", "read the login shell's environment"],
  ["store open", "opened the store"],
  ["server set up", "nyte server is running"],
] as const;

export const FIRST_FEEDS = [
  "server.version",
  "chats.watch",
  "activity.watch",
  "models.watch",
  "workspaces.watch",
  "settings.watch",
  "turns.watch",
];

function childName(command: string): string {
  if (command.includes("process.versions.node")) return "runtime check";
  const verb = / server (start|status|stop)\b/u.exec(command)?.[1];

  if (verb !== undefined) return `nyte server ${verb}`;

  return command.split(" ")[0]?.split("/").at(-1) ?? command;
}

export function firstAnswers(frames: readonly SocketFrame[]): ReadonlyMap<string, number> {
  const asked = new Map<number, string>();
  const answers = new Map<string, number>();

  for (const [at, tag, id, method] of frames) {
    if (tag === REQUEST && method !== undefined) asked.set(id, method);
    const answered = REPLIES.has(tag) ? asked.get(id) : undefined;

    if (answered !== undefined && !answers.has(answered)) answers.set(answered, at);
  }

  return answers;
}

/** When each step of a launch was reached, in ms after the app's process was started. */
export function launchTimeline(seen: LaunchSeen): Readonly<Record<string, number>> {
  const steps: Record<string, number> = {};
  const put = (name: string, at: number | undefined): void => {
    if (at !== undefined && steps[name] === undefined) {
      steps[name] = Math.round(at - seen.spawned);
    }
  };
  const event = (name: string): number | undefined =>
    seen.record.events.find((one) => one.name === name)?.at;

  put("main script", seen.marks.script);
  put("app ready", seen.marks.ready);
  for (const child of seen.marks.children) {
    const name = childName(child.command);

    put(`${name} begins`, child.started);
    put(`${name} ends`, child.ended);
  }
  for (const line of seen.log.split("\n")) {
    const at = Date.parse(/^time=(\S+)/u.exec(line)?.[1] ?? "");

    if (!(at >= Math.floor(seen.spawned))) continue;
    for (const [name, message] of LOGGED) {
      if (line.includes(`msg="${message}"`)) put(name, at);
    }
  }
  put("socket answers", seen.answers);
  put("window created", seen.record.created);
  put("page starts", seen.probe.start);
  put("page script starts", seen.probe.gate ?? undefined);
  put("page connected", seen.opened);
  const answers = firstAnswers(seen.frames);

  for (const method of FIRST_FEEDS) put(`${method} answers`, answers.get(method));
  put("sidebar painted", seen.probe.firsts.sidebar?.painted);
  put("transcript painted", seen.probe.firsts.transcript?.painted);
  const show = event("show");

  put("window shown", show);
  const visible = seen.probe.frames.filter((frame) => show !== undefined && frame.at >= show);
  const splashed = visible[0]?.splash === "shown";
  const gone = visible.find((frame) => frame.splash === null);

  if (splashed) {
    put("splash shown", show);
    put("splash gone", gone?.at);
  }
  put("content on screen", splashed ? gone?.at : show);

  return steps;
}

export interface LaunchSummary {
  readonly launches: number;
  readonly splashes: number;
  readonly emptyFrames: number;
  readonly steps: Readonly<Record<string, Spread>>;
  /** From the page's script starting to the content on screen, the wait the page can do something about. */
  readonly pageToContentMs: Spread;
}

export function summarizeLaunches(
  runs: readonly {
    readonly steps: Readonly<Record<string, number>>;
    readonly emptyFrames: number;
  }[],
): LaunchSummary {
  const names = [...new Set(runs.flatMap((run) => Object.keys(run.steps)))];
  const steps = names
    .map((name) => [name, spread(runs.flatMap((run) => run.steps[name] ?? []))] as const)
    .toSorted(([, left], [, right]) => left.median - right.median);

  return {
    launches: runs.length,
    splashes: runs.filter((run) => run.steps["splash shown"] !== undefined).length,
    emptyFrames: runs.reduce((sum, run) => sum + run.emptyFrames, 0),
    steps: Object.fromEntries(steps),
    pageToContentMs: spread(
      runs.flatMap(({ steps: { "content on screen": content, "page starts": page } }) =>
        content === undefined || page === undefined ? [] : [content - page],
      ),
    ),
  };
}
