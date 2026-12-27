import { randomUUIDv7 } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { startAgent } from "../lib/agent.ts";
import type { Behaviour } from "../lib/behaviour.ts";
import type { ClaudeSession } from "../lib/claude.ts";
import { git } from "../lib/git.ts";
import type { AgentSetup } from "../lib/setup.ts";
import { append } from "../lib/trace.ts";
import { clip } from "./clip.ts";
import { findIdMisfit } from "./ids.ts";
import { failed, ok, numberField, textField } from "./result.ts";
import type { Tool, ToolResult } from "./result.ts";
import type { AwaitJob } from "./shell.ts";

const TRANSCRIPT_HEAD = 4 * 1024;
const TRANSCRIPT_TAIL = 12 * 1024;
const PART_CHARS = 512;

interface Subagent {
  readonly id: string;
  readonly setup: AgentSetup;
  session: ClaudeSession;
  report: Promise<ToolResult>;
  isWorking: boolean;
  isReportDue: boolean;
  isStopped: boolean;
}

type SubagentTools = Readonly<
  Record<"delegate" | "send" | "await" | "readAgent" | "stop", Tool>
> & { readonly stopAll: () => Promise<void> };

/** The tools that run subagents, each a Claude Code process of its own with the same env. */
export function subagentTools(
  parent: AgentSetup,
  awaitJob: AwaitJob,
  behaviour: Behaviour,
): SubagentTools {
  const subagents = new Map<string, Subagent>();

  const withSubagent =
    (
      tool: string,
      problem: string,
      use: (
        subagent: Subagent,
        input: Readonly<Record<string, unknown>>,
      ) => ToolResult | Promise<ToolResult>,
    ): Tool =>
    (input) => {
      const id = String(input["chat"]);
      const misfit = findIdMisfit(tool, "chat", { name: "chat", prefix: "chat" }, id);
      if (misfit !== undefined) return failed(misfit);
      const subagent = subagents.get(id);
      if (subagent !== undefined) return use(subagent, input);
      return failed(
        `${problem}: ${id} isn't a subagent of this chat; give the ID delegate answered with`,
      );
    };
  const awaitSubagent = withSubagent("await", "Couldn't wait for it", (subagent, input) =>
    awaitReport(subagent, numberField(input["timeout"])),
  );

  return {
    async delegate(input) {
      const id = `chat_${randomUUIDv7()}`;
      const { folder, place } =
        input["worktree"] === true ? addWorktree(parent, id) : { folder: parent.folder, place: "" };
      const model = readModel(input["model"]) ?? parent.model;
      if (!/^(?:claude-|opus$)/u.test(model)) {
        return failed(`Couldn't start the other agent: ${model} can't be reached from here.`);
      }
      const setup = {
        ...parent,
        agent: id,
        folder,
        model: model.replace(/-fast$/u, ""),
        answers: [],
      };
      const subagent: Subagent = {
        id,
        setup,
        session: startAgent(setup),
        report: Promise.resolve(ok("")),
        isWorking: false,
        isReportDue: false,
        isStopped: false,
      };
      subagents.set(id, subagent);
      giveWork(subagent, String(input["task"]));
      if (input["background"] === true) {
        reportLater(subagent);
        return ok(`Started in ${id}. Its report will arrive as a message.${place}`);
      }
      const result = await awaitReport(subagent, numberField(input["timeout"]));
      return { ...result, output: `${result.output}${place}` };
    },
    send: withSubagent("send", "Couldn't send", (subagent, input) => {
      if (subagent.isStopped) {
        subagent.session = startAgent(subagent.setup);
        subagent.isStopped = false;
      }
      giveWork(subagent, String(input["text"]));
      reportLater(subagent);
      return ok(
        `Sent to ${subagent.id}. Its report will arrive as a message, or take it with await.`,
      );
    }),
    await(input) {
      const id = String(input["chat"]);
      if (!id.startsWith("term_")) return awaitSubagent(input);
      switch (behaviour.await_job_ids) {
        case "error":
          return awaitSubagent(input);
        case "redirect":
          return failed(
            `${id} is a background job, not a subagent. Read its state and output with the job tool, or end your turn: its result arrives as a message once it ends.`,
          );
        case "accept":
          return awaitJob(id, numberField(input["timeout"]) ?? 0);
      }
    },
    readAgent: withSubagent("read_agent", "Couldn't read it", (subagent) =>
      ok(readTranscript(subagent.setup)),
    ),
    stop: withSubagent("stop", "Couldn't stop it", async (subagent) => {
      if (!subagent.isWorking) return ok(`${subagent.id} wasn't working.`);
      takeReport(subagent);
      subagent.isStopped = true;
      await subagent.session.close();
      return ok(`Stopped ${subagent.id}.`);
    }),
    async stopAll() {
      await Promise.all([...subagents.values()].map(({ session }) => session.close()));
    },
  };

  function reportLater(subagent: Subagent): void {
    if (subagent.isReportDue) return;
    subagent.isReportDue = true;
    append(parent.background, { kind: "started", id: subagent.id, work: "subagent" });
    void deliver(subagent);
  }

  async function deliver(subagent: Subagent): Promise<void> {
    let { report } = subagent;
    let result = await report;
    while (report !== subagent.report) {
      ({ report } = subagent);
      result = await report;
    }
    if (!subagent.isReportDue) return;
    subagent.isReportDue = false;
    const text = `Report from the chat you delegated to:\n\n${result.output}`;
    append(parent.background, { kind: "report", id: subagent.id, text });
  }

  function takeReport(subagent: Subagent): void {
    if (!subagent.isReportDue) return;
    subagent.isReportDue = false;
    append(parent.background, { kind: "taken", id: subagent.id });
  }

  async function awaitReport(subagent: Subagent, seconds = 0): Promise<ToolResult> {
    const wasDue = subagent.isReportDue;
    subagent.isReportDue = false;
    const timer = new AbortController();
    const late = delay(seconds * 1000, undefined, { signal: timer.signal }).catch(() => undefined);
    const result = await (seconds === 0 ? subagent.report : Promise.race([subagent.report, late]));
    timer.abort();
    if (result !== undefined) {
      if (wasDue) append(parent.background, { kind: "taken", id: subagent.id });
      return result;
    }
    subagent.isReportDue = wasDue;
    reportLater(subagent);
    return ok(`${subagent.id} is still working. Its report will arrive as a message.`);
  }
}

function readModel(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null || !("id" in value)) return undefined;
  return textField(value.id);
}

function giveWork(subagent: Subagent, text: string): void {
  const earlier = subagent.report;
  subagent.isWorking = true;
  const report = earlier
    .then(async () => subagent.session.say(text))
    .then(
      (turn) => ok(turn.text),
      (error: unknown) =>
        failed(`The agent failed: ${error instanceof Error ? error.message : String(error)}`),
    )
    .then((result) => {
      if (subagent.report === report) subagent.isWorking = false;
      return result;
    });
  subagent.report = report;
}

function addWorktree(parent: AgentSetup, id: string): { folder: string; place: string } {
  const branch = `nyte/${id.slice(-8)}`;
  const top = git(parent.folder, ["rev-parse", "--show-toplevel"]);
  const root = path.join(parent.place, "worktrees", id.slice(-8));
  git(parent.folder, ["worktree", "add", "-q", "-b", branch, root]);
  const folder = path.join(root, path.relative(top, parent.folder));
  const place = `\n\nIt works in ${folder} on the branch ${branch}. Once its commits are merged, remove both: git worktree remove "$(git -C '${folder}' rev-parse --show-toplevel)" && git branch -d ${branch}`;
  return { folder, place };
}

interface TranscriptLine {
  readonly message?: { readonly content?: string | readonly TranscriptPart[] };
}

interface TranscriptPart {
  readonly type: string;
  readonly text?: string;
  readonly name?: string;
  readonly input?: unknown;
  readonly content?: unknown;
}

function readTranscript(setup: AgentSetup): string {
  const file = path.join(setup.control, `${setup.agent}.transcript.jsonl`);
  const parts = readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.endsWith("}"))
    .flatMap((line) => {
      const { message }: TranscriptLine = JSON.parse(line);
      return typeof message?.content === "string" ? [] : (message?.content ?? []);
    })
    .flatMap((part) => {
      switch (part.type) {
        case "text":
          return [`assistant: ${part.text}`];
        case "tool_use":
          return [
            `→ ${part.name?.replace("mcp__nyte__", "")} ${shorten(JSON.stringify(part.input))}`,
          ];
        case "tool_result":
          return [`← ${shorten(JSON.stringify(part.content))}`];
        default:
          return [];
      }
    });
  return clip(Buffer.from(`${parts.join("\n")}\n`), TRANSCRIPT_HEAD, TRANSCRIPT_TAIL);
}

function shorten(text: string): string {
  return text.length <= PART_CHARS ? text : `${text.slice(0, PART_CHARS)}…`;
}
