import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import type { AgentSetup } from "../lib/setup.ts";
import { readBackground } from "../lib/trace.ts";
import { shellTools } from "./shell.ts";
import { subagentTools } from "./subagents.ts";

const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "nyte-eval-test-")));
const env = path.join(import.meta.dirname, "../env");
const setup: AgentSetup = {
  agent: "main",
  folder,
  place: folder,
  control: folder,
  home: homedir(),
  path: process.env["PATH"] ?? "",
  skills: path.join(env, "skills"),
  env,
  model: "none",
  answers: [],
  omitSections: [],
  trace: path.join(folder, "trace.jsonl"),
  background: path.join(folder, "background.jsonl"),
};
const shell = shellTools(setup);

async function startJob(command: string): Promise<string> {
  const { output } = await shell.shell({ command, background: true });
  return /term_[\w-]+/u.exec(output)?.[0] ?? "";
}

after(() => {
  shell.stopAll();
  rmSync(folder, { recursive: true });
});

void describe("await with a job's ID", () => {
  void test("error answers as Nyte does", async () => {
    const tools = subagentTools(setup, shell.awaitJob, {
      await_job_ids: "error",
      parallel_calls: "all",
      edit_whole_file: "refuse",
    });
    const { output, outcome } = await tools.await({
      chat: "term_01a28adf-5f9d-754b-aebb-4131db65e2d3",
    });
    assert.equal(outcome, "error");
    assert.equal(
      output,
      `The input doesn't fit await: json: cannot unmarshal JSON string into Go id.ID[github.com/interfaces-lab/nyte/server/internal/id.chat] within "/chat": "term_01a28adf-5f9d-754b-aebb-4131db65e2d3" isn't a chat ID; it should be chat_ and a lowercase UUID`,
    );
  });

  void test("redirect names the job tool", async () => {
    const tools = subagentTools(setup, shell.awaitJob, {
      await_job_ids: "redirect",
      parallel_calls: "all",
      edit_whole_file: "refuse",
    });
    const { output, outcome } = await tools.await({ chat: "term_1" });
    assert.equal(outcome, "error");
    assert.match(output, /background job, not a subagent\. .* job tool/u);
  });

  void test("accept waits for the job, which then isn't reported again", async () => {
    const tools = subagentTools(setup, shell.awaitJob, {
      await_job_ids: "accept",
      parallel_calls: "all",
      edit_whole_file: "refuse",
    });
    const id = await startJob("sleep 1.5; echo built");
    const early = await tools.await({ chat: id, timeout: 0.01 });
    assert.match(early.output, /is running\]/u);
    const { output } = await tools.await({ chat: id });
    assert.equal(output, `[job ${id} exited with code 0]\nbuilt\n`);
    const kinds = readBackground(setup.background)
      .filter((event) => event.id === id)
      .map(({ kind }) => kind);
    assert.deepEqual(kinds, ["started", "taken"]);
  });
});

void describe("a chat ID", () => {
  void test("of no subagent is refused as Nyte does", async () => {
    const tools = subagentTools(setup, shell.awaitJob, {
      await_job_ids: "error",
      parallel_calls: "all",
      edit_whole_file: "refuse",
    });
    const chat = "chat_01a28adf-5f9d-754b-aebb-4131db65e2d3";
    const { output } = await tools.send({ chat, text: "go on" });
    assert.equal(
      output,
      `Couldn't send: ${chat} isn't a subagent of this chat; give the ID delegate answered with`,
    );
  });
});
