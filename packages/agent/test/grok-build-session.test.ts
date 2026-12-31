import path from "node:path";
import { describe, expect, onTestFinished, test } from "vitest";
import type { AgentWriter } from "../src/agents/writer.ts";
import { sdkInstall } from "../src/harness/grok-build-install.ts";
import { openGrokSession } from "../src/harness/grok-build-session.ts";
import { grokWorkers } from "../src/harness/grok-build-workers.ts";
import type { GrokWorker } from "../src/harness/grok-build-workers.ts";
import type {
  HarnessSession,
  SessionEvents,
  SessionOptions,
  SubagentEnd,
  TurnSink,
} from "../src/harness/harness.ts";
import { RunFailure } from "../src/run-failure.ts";
import { tempFolder } from "./agents.ts";
import { CATALOG_MODELS, cursorMachine } from "./fake-cursor.ts";
import type { CursorMachine } from "./fake-cursor.ts";

interface Opened {
  readonly machine: CursorMachine;
  readonly worker: GrokWorker;
  readonly session: HarnessSession;
  readonly cwd: string;
  readonly logged: string[];
}

async function open(options: Partial<SessionOptions> = {}): Promise<Opened> {
  const machine = cursorMachine();
  const { folder } = await sdkInstall(path.join(machine.folder, "sdk"), machine.env).ensure();
  const worker = await grokWorkers(path.join(machine.folder, "state")).acquire(folder, machine.env);
  const cwd = tempFolder();
  const logged: string[] = [];
  const session = await openGrokSession({
    worker,
    apiKey: "grok_key",
    catalog: (id) => CATALOG_MODELS.find((model) => model.id === id),
    session: {
      cwd,
      env: { NYTE_CHAT: "chat_1" },
      model: { id: "grok-5", modes: [] },
      log: (line) => void logged.push(line),
      ...options,
    },
  });

  onTestFinished(() => session.close());

  return { machine, worker, session, cwd, logged };
}

function recordSink() {
  let said = "";
  const waiting: { readonly text: string; readonly wake: () => void }[] = [];
  const writer: AgentWriter = {
    text(delta) {
      said += delta;
      for (const each of waiting.filter(({ text }) => said.includes(text))) each.wake();
    },
    thinking: () => undefined,
    tool: () => undefined,
    toolOutput: () => undefined,
    toolResult: () => undefined,
    locate: async () => undefined,
    compact: () => undefined,
    usage: () => undefined,
    takeText() {
      const taken = said;

      said = "";

      return taken;
    },
    flush: async () => undefined,
    finish: async () => undefined,
  };
  const sink: TurnSink = {
    writer,
    ask: async () => ({}),
    askQuestions: async () => ({}),
    retrying: () => undefined,
    progress: () => undefined,
    reportJob: () => undefined,
  };

  return {
    sink,
    said: () => said,
    saying: (text: string) =>
      new Promise<void>((wake) => {
        if (said.includes(text)) wake();
        else waiting.push({ text, wake });
      }),
  };
}

type PromptImages = Parameters<HarnessSession["prompt"]>[0]["images"];

const prompt = (text: string, images: PromptImages = []) => ({ text, images });

describe("openGrokSession", () => {
  test("opens in full access, with the folder's own settings only when the folder is trusted", async () => {
    const trusted = await open({ trust: { untrusted: false, distrust: [] } });
    const untrusted = await open({ trust: { untrusted: true, distrust: [] } });

    expect(trusted.session.id).toMatch(/^agent-/u);
    expect(trusted.machine.sdkCalls("create")).toMatchObject([
      {
        apiKey: "grok_key",
        model: {
          id: "grok-5",
          params: [
            { id: "effort", value: "medium" },
            { id: "context", value: "200k" },
            { id: "fast", value: "false" },
          ],
        },
        local: {
          cwd: trusted.cwd,
          autoReview: false,
          sandboxOptions: { enabled: false },
          settingSources: ["project", "user", "team", "mdm", "plugins"],
        },
      },
    ]);
    expect(untrusted.machine.sdkCalls("create")).toMatchObject([
      { local: { settingSources: ["user", "team", "mdm"] } },
    ]);
  });

  test("streams text or a result-only reply, and applies a new model and images on the next run", async () => {
    const { machine, session } = await open();
    const { sink, said } = recordSink();

    await session.prompt(prompt("hello"), sink);
    expect(said()).toBe("Hello there.");
    await session.configure({ id: "grok-5", thinking: "high", modes: ["fast"] });
    await session.prompt(
      prompt("result", [{ type: "image", mime: "image/png", base64: "AAAA", path: "/a.png" }]),
      sink,
    );
    expect(said()).toBe("Hello there.Only the result.");
    expect(machine.sdkCalls("send").at(-1)).toMatchObject({
      model: {
        id: "grok-5",
        params: [
          { id: "effort", value: "high" },
          { id: "context", value: "200k" },
          { id: "fast", value: "true" },
        ],
      },
      mcp: [],
      images: 1,
    });
  });

  test("Nyte's tools go with every run, and a team policy that refuses them leaves the run without", async () => {
    const { machine, session, logged } = await open({
      tools: { url: "http://127.0.0.1:1/mcp", token: "secret" },
    });
    const { sink, said } = recordSink();

    await session.prompt(prompt("blocked"), sink);
    await session.prompt(prompt("hello"), sink);

    expect(said()).toBe("Without tools.Hello there.");
    expect(machine.sdkCalls("send").map((sent) => sent["mcp"])).toEqual([["nyte"], [], []]);
    expect(logged).toEqual([
      "Grok Build's team MCP policy blocks nyte, so it goes on without Nyte's tools. A team admin can allow the nyte server.",
    ]);
  });

  test("a steer goes into the running turn, unless it has images, which wait for the next", async () => {
    const { session } = await open();
    const { sink, said, saying } = recordSink();
    const working = saying("Working.");
    const turn = session.prompt(prompt("wait"), sink);

    await working;
    expect(
      await session.steer(
        prompt("look", [{ type: "image", mime: "image/png", base64: "AAAA", path: "/a.png" }]),
      ),
    ).toBe(false);
    expect(await session.steer(prompt("also this"))).toBe(true);
    await turn;
    expect(said()).toBe("Working. Steered: also this");
    expect(await session.steer(prompt("late"))).toBe(false);
  });

  test("a Stop cancels the run, and the prompt ends without an error", async () => {
    const { machine, session } = await open();
    const { sink, saying } = recordSink();
    const working = saying("Working.");
    const turn = session.prompt(prompt("wait"), sink);

    await working;
    await session.interrupt();
    await expect(turn).resolves.toBeUndefined();
    expect(machine.sdkCalls("cancel")).toHaveLength(1);
  });

  test("a background Task subagent shows what it writes and ends when it does, or fails with a run that was stopped", async () => {
    const ended: SubagentEnd[] = [];
    const scout = recordSink();
    const events: SessionEvents = {
      subagent: () => ({
        writer: scout.sink.writer,
        opened: Promise.resolve(undefined),
        end: (end) => void ended.push(end),
      }),
      background: () => undefined,
      commandEnded: () => undefined,
      limits: () => undefined,
      woke: () => undefined,
    };
    const { session } = await open({ events });
    const finishing = recordSink();
    const finished = session.prompt(prompt("background"), finishing.sink);

    await finishing.saying("Working.");
    expect(scout.said()).toBe("Looking.");
    expect(ended).toEqual([]);
    await session.steer(prompt("go on"));
    await finishing.saying(" Told.");
    expect(ended).toEqual([{ told: true }]);
    await session.steer(prompt("go on"));
    await finished;
    expect(ended).toEqual([{ told: true }]);

    const stopping = recordSink();
    const stopped = session.prompt(prompt("background"), stopping.sink);

    await stopping.saying("Working.");
    await session.interrupt();
    await stopped;
    expect(ended.at(-1)).toEqual({
      error: "The turn ended before this subagent finished.",
      told: true,
    });
  });

  test("a failed run is told as the failure it is", async () => {
    const { session } = await open();
    const { sink } = recordSink();
    const failure = async (text: string) =>
      session.prompt(prompt(text), sink).then(
        () => undefined,
        (error: unknown) => (error instanceof RunFailure ? error.failure : String(error)),
      );

    expect(await failure("fail:RATE_LIMITED")).toBe("rate_limit");
    expect(await failure("throw:AuthenticationError")).toBe("auth");
    expect(await failure("transport")).toBe("network");
    expect(await failure("fail:run_limit_reached")).toBe(
      "Error: Grok Build ended the turn with an error: Failed with run_limit_reached.",
    );
  });

  test("compacting writes a summary, then has the agent shorten its own context", async () => {
    const { machine, session } = await open();
    const { sink } = recordSink();

    expect(await session.compact?.("the plan", "Summarize what was said.", sink)).toBe(
      "Hello there.",
    );
    expect(machine.sdkCalls("summarize")).toHaveLength(1);
  });

  test("resuming reopens or rejects, and closing gives the worker back", async () => {
    const { machine, worker, session } = await open({
      resume: { kind: "continue", session: "agent-kept" },
    });

    expect(session.id).toBe("agent-kept");
    expect(machine.sdkCalls("resume")).toMatchObject([{ agentId: "agent-kept" }]);
    await session.close();
    expect(session.hasExited).toBe(true);
    expect(worker.hasExited).toBe(true);
    await expect(open({ resume: { kind: "continue", session: "gone-1" } })).rejects.toThrow(
      "No agent gone-1.",
    );
  });
});
