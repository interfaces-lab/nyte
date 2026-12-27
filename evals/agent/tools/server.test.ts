import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { after, describe, test } from "node:test";
import { git } from "../lib/git.ts";
import { sandboxed } from "../lib/sandbox.ts";
import type { AgentSetup } from "../lib/setup.ts";
import { readBackground, readTrace } from "../lib/trace.ts";

interface Reply {
  readonly id: number;
  readonly result: {
    readonly content: readonly { readonly text: string }[];
    readonly isError: boolean;
  };
}

const runDir = realpathSync(mkdtempSync(path.join(tmpdir(), "nyte-eval-test-")));
const folder = path.join(runDir, "workspace");
const setup: AgentSetup = {
  agent: "main",
  folder,
  place: runDir,
  control: runDir,
  skills: path.join(import.meta.dirname, "../env/skills"),
  home: homedir(),
  path: process.env["PATH"] ?? "",
  env: path.join(import.meta.dirname, "../env"),
  model: "none",
  answers: ["Postgres"],
  omitSections: [],
  trace: path.join(runDir, "trace.jsonl"),
  background: path.join(runDir, "background.jsonl"),
};
mkdirSync(folder);
git(folder, ["init", "-q"]);
writeFileSync(path.join(folder, ".gitignore"), "dist/\n");
mkdirSync(path.join(folder, "dist"));
writeFileSync(path.join(folder, "a.txt"), "one\ntwo\ntwo\n");
writeFileSync(path.join(runDir, "setup.json"), JSON.stringify(setup));

const [command = "", ...args] = sandboxed(process.execPath, [
  path.join(import.meta.dirname, "server.ts"),
]);
const server = spawn(command, args, {
  env: { ...process.env, NYTE_SETUP: path.join(runDir, "setup.json") },
  stdio: ["pipe", "pipe", "inherit"],
});
const waiting = new Map<number, (reply: Reply) => void>();
createInterface({ input: server.stdout }).on("line", (line) => {
  const reply: Reply = JSON.parse(line);
  waiting.get(reply.id)?.(reply);
});
let calls = 0;

async function call(name: string, input: object): Promise<{ text: string; isError: boolean }> {
  calls += 1;
  const id = calls;
  const { promise, resolve } = Promise.withResolvers<Reply>();
  waiting.set(id, resolve);
  const params = { name, arguments: input };
  server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params })}\n`);
  const { result } = await promise;
  return { text: result.content[0]?.text ?? "", isError: result.isError };
}

after(async () => {
  const closed = new Promise((resolve) => server.once("close", resolve));
  server.stdin.end();
  await closed;
  rmSync(runDir, { recursive: true });
});

void describe("files", () => {
  void test("Read numbers lines and says how to go on", async () => {
    const read = await call("Read", { path: "a.txt", limit: 1 });
    assert.equal(read.text, "1\tone\n… 2 more lines; continue with offset 2.");
    assert.deepEqual(await call("Read", { path: "b.txt" }), {
      text: "b.txt is not there.",
      isError: true,
    });
  });

  void test("Read finds a home skill in the attempt's copy", async () => {
    const read = await call("Read", { path: "~/.nyte/agent/skills/canvas/SKILL.md", limit: 2 });
    assert.match(read.text, /^1\t---\n2\tname: canvas/u);
  });

  void test("list leaves out what git ignores", async () => {
    const listed = await call("list", {});
    assert.equal(listed.text, ".gitignore\na.txt\nLeft out because git ignores them: dist/.");
  });

  void test("Edit refuses text that is missing or found twice", async () => {
    assert.match(
      (await call("Edit", { path: "a.txt", old: "three", new: "" })).text,
      /doesn't appear/u,
    );
    assert.match((await call("Edit", { path: "a.txt", old: "two", new: "2" })).text, /2 times/u);
    const edited = await call("Edit", { path: "a.txt", old: "two", new: "$&", all: true });
    assert.match(edited.text, /in 2 places\.$/u);
    assert.equal(readFileSync(path.join(folder, "a.txt"), "utf8"), "one\n$&\n$&\n");
  });
});

void describe("shell", () => {
  void test("joins stdout and stderr and shows a failing exit code", async () => {
    const ran = await call("shell", { command: "echo out; echo err >&2; exit 3" });
    assert.deepEqual(ran, { text: "out\nerr\nExit code 3.", isError: true });
  });

  void test("cuts long output to its start and end", async () => {
    const { text } = await call("shell", { command: "seq 1 20000" });
    assert.match(text, /^1\n2\n.*\n\[… \d+ bytes cut …\]\n.*\n20000\n$/su);
    assert.ok(text.length < 33 * 1024);
  });

  void test("runs calls that arrive together at the same time", async () => {
    const wait = "for i in $(seq 100); do [ -e met ] && exit 0; sleep 0.05; done; exit 1";
    const [waited] = await Promise.all([
      call("shell", { command: wait }),
      call("shell", { command: "touch met" }),
    ]);
    assert.equal(waited.isError, false);
  });

  void test("shows a command nothing of the harness", async () => {
    const { text } = await call("shell", { command: "env" });
    assert.doesNotMatch(text, /^(?:NYTE_|EVAL_|CLAUDE)/mu);
  });

  void test("ends what a command leaves running", async () => {
    const { text } = await call("shell", { command: "sleep 600 & echo $!" });
    const { text: alive } = await call("shell", { command: `kill -0 ${text.trim()}` });
    assert.match(alive, /No such process/u);
  });

  void test("can't write to the repository or signal the user's processes", async () => {
    const target = path.join(import.meta.dirname, "sandbox-probe");
    assert.match((await call("shell", { command: `touch ${target}` })).text, /not permitted/u);
    assert.match(
      (await call("shell", { command: `kill -0 ${process.pid}` })).text,
      /not permitted/u,
    );
  });

  void test("a job is read, stopped, and not reported once stopped", async () => {
    const started = await call("shell", { command: "echo up; sleep 600", background: true });
    const id = /term_[\w-]+/u.exec(started.text)?.[0] ?? "";
    assert.match((await call("job", { id })).text, /is running\]\nup/u);
    assert.match((await call("job", { id, stop: true })).text, /exited when it was stopped\]/u);
    const kinds = readBackground(setup.background).map(({ kind }) => kind);
    assert.deepEqual(kinds, ["started", "taken"]);
  });
});

void describe("calls", () => {
  void test("an input that doesn't fit the schema is refused", async () => {
    const { text, isError } = await call("Edit", { path: "a.txt", text: "x" });
    assert.ok(isError);
    assert.match(text, /The input doesn't fit Edit: input\.new is missing/u);
  });

  void test("a question gets the case's answers, then a dismissal", async () => {
    const questions = [{ question: "Which store?", header: "Store", options: [] }];
    assert.equal((await call("question", { questions })).text, "Which store?: Postgres");
    const dismissed = await call("question", { questions });
    assert.equal(dismissed.text, "The user dismissed the question.");
  });

  void test("every call is in the trace", () => {
    const traced = readTrace(setup.trace).filter(({ kind }) => kind === "call");
    assert.equal(traced.length, calls);
  });
});
