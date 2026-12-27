import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomUUIDv7 } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { cleanEnvironment } from "../lib/claude.ts";
import type { AgentSetup } from "../lib/setup.ts";
import { redirectSkills } from "../lib/skills.ts";
import { append } from "../lib/trace.ts";
import { clip } from "./clip.ts";
import { findIdMisfit } from "./ids.ts";
import { failed, ok, textField } from "./result.ts";
import type { Tool, ToolResult } from "./result.ts";

const TIME_LIMIT_MS = 10 * 60_000;
const JOB_HEAD_START_MS = 1000;
const COMMAND_BYTES = 200;
const REPORT_HEAD = 1024;
const REPORT_TAIL = 3 * 1024;

interface Running {
  readonly child: ChildProcess;
  readonly command: string;
  readonly chunks: Buffer[];
  readonly ended: Promise<number>;
  code?: number;
  isStopped: boolean;
  isAwaited: boolean;
}

/** Waits for a job as await does for a subagent, for an env that lets it. */
export type AwaitJob = (id: string, seconds: number) => Promise<ToolResult>;

/** The shell and job tools, and a way to end every command still going. */
export function shellTools(setup: AgentSetup): {
  shell: Tool;
  job: Tool;
  awaitJob: AwaitJob;
  stopAll: () => void;
} {
  const live = new Set<Running>();
  const jobs = new Map<string, Running>();

  const start = (command: string, folder: string): Running => {
    const script = redirectSkills(command, setup.skills, setup.home);
    const child = spawn("/bin/sh", ["-c", 'exec /bin/sh -c "$1" 2>&1', "sh", script], {
      cwd: folder,
      detached: true,
      env: {
        ...cleanEnvironment(),
        HOME: setup.home,
        PATH: setup.path,
        PWD: folder,
        pnpm_config_verify_deps_before_run: "false",
      },
      stdio: ["ignore", "pipe", "ignore"],
    });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.once("exit", () => endGroup(child, "SIGKILL"));
    const ended = new Promise<number>((resolve) => {
      child.once("error", () => resolve(127));
      child.once("close", (code) => resolve(code ?? -1));
    });
    const running: Running = { child, command, chunks, ended, isStopped: false, isAwaited: false };
    live.add(running);
    void ended.then((code) => {
      running.code = code;
      live.delete(running);
    });
    return running;
  };

  const startJob = async (command: string, folder: string) => {
    const running = start(command, folder);
    const wait = new AbortController();
    const headStart = delay(JOB_HEAD_START_MS, undefined, { signal: wait.signal });
    const code = await Promise.race([running.ended, headStart.catch(() => undefined)]);
    wait.abort();
    if (code !== undefined) return answer(running, code);
    const id = `term_${randomUUIDv7()}`;
    jobs.set(id, running);
    append(setup.background, { kind: "started", id, work: "job" });
    void running.ended.then((ended) => {
      if (running.isStopped || running.isAwaited) {
        return append(setup.background, { kind: "taken", id });
      }
      const text = `[job ${id} ended] ${exitNote(ended)}\n$ ${shortenCommand(command)}\n${clip(printed(running), REPORT_HEAD, REPORT_TAIL)}`;
      return append(setup.background, { kind: "report", id, text });
    });
    return ok(
      `Running in the background as job ${id}. Its result will arrive as a message once it ends; until then, read it or stop it with job. So far it printed:\n${clip(printed(running))}`,
    );
  };

  return {
    async shell(input) {
      const command = String(input["command"]);
      const folder = textField(input["cwd"]) ?? setup.folder;
      if (!path.isAbsolute(folder)) {
        return failed(`cwd is ${JSON.stringify(folder)}; give an absolute path`);
      }
      if (!existsSync(folder)) {
        return failed(`Couldn't run the command: chdir ${folder}: no such file or directory`);
      }
      if (input["background"] === true) return startJob(command, folder);

      const running = start(command, folder);
      const timer = setTimeout(() => stop(running), TIME_LIMIT_MS);
      const code = await running.ended;
      clearTimeout(timer);
      return running.isStopped
        ? failed(withNote(running, "Ended at its time limit of 10m0s."))
        : answer(running, code);
    },
    async job(input) {
      const id = String(input["id"]);
      const misfit = findIdMisfit("job", "id", { name: "terminal", prefix: "term" }, id);
      if (misfit !== undefined) return failed(misfit);
      const running = jobs.get(id);
      if (running === undefined) return failed(`This chat has no job ${id}.`);
      if (input["stop"] === true && running.code === undefined) {
        stop(running);
        await running.ended;
      }
      return ok(describeJob(id, running));
    },
    async awaitJob(id, seconds) {
      const running = jobs.get(id);
      if (running === undefined) return failed(`This chat has no job ${id}.`);
      running.isAwaited = true;
      const timer = new AbortController();
      const late = delay(seconds * 1000, undefined, { signal: timer.signal }).catch(
        () => undefined,
      );
      await (seconds === 0 ? running.ended : Promise.race([running.ended, late]));
      timer.abort();
      running.isAwaited = running.code !== undefined;
      return ok(describeJob(id, running));
    },
    stopAll() {
      for (const { child } of live) endGroup(child, "SIGKILL");
    },
  };
}

function describeJob(id: string, running: Running): string {
  const state =
    running.code === undefined
      ? "is running"
      : exitNote(running.code).replace(/\.$/u, "").toLowerCase();
  return `[job ${id} ${state}]\n${clip(printed(running))}`;
}

function shortenCommand(command: string): string {
  const bytes = Buffer.from(command);
  if (bytes.length <= COMMAND_BYTES) return command;
  return `${bytes
    .subarray(0, COMMAND_BYTES)
    .toString("utf8")
    .replace(/\uFFFD+$/u, "")}…`;
}

function answer(running: Running, code: number) {
  if (code === 0) return ok(clip(printed(running)));
  return failed(withNote(running, `Exit code ${code}.`));
}

function withNote(running: Running, note: string): string {
  const output = clip(printed(running));
  return `${output}${output === "" || output.endsWith("\n") ? "" : "\n"}${note}`;
}

function printed(running: Running): Buffer {
  return Buffer.concat(running.chunks);
}

function stop(running: Running): void {
  running.isStopped = true;
  endGroup(running.child, "SIGKILL");
}

function endGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, signal);
  } catch {}
}

function exitNote(code: number): string {
  return code < 0 ? "Exited when it was stopped." : `Exited with code ${code}.`;
}
