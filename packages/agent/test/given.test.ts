import { expect, test } from "vitest";
import type { ChatsEntry, IdEntry } from "@nyte-ai/sdk/server";
import type { AgentPrompt } from "../src/agents/prompt.ts";
import { harnessEngine } from "../src/harness/engine.ts";
import type { Harness } from "../src/harness/harness.ts";
import { GO_ON } from "../src/harness/handoff.ts";
import type { Turn } from "../src/turn.ts";
import { tempFolder } from "./agents.ts";

const never = (): Promise<never> => new Promise(() => undefined);
const PNG = { type: "image", mime: "image/png", base64: "cG5n" } as const;

function cutOffChat() {
  const blobs = new Map<string, string>();
  const history: ChatsEntry[] = [];
  const queued: ChatsEntry[] = [];
  let arrived = Promise.withResolvers<void>();

  const entry = (message: ChatsEntry["message"]): ChatsEntry => ({
    id: `entry_${history.length + queued.length + 1}`,
    number: history.length + queued.length + 1,
    run: "run_1",
    created_at: "",
    message,
  });
  const says = (text: string): ChatsEntry =>
    entry({
      role: "user",
      parts: [
        { type: "text", text },
        { type: "file", path: `/${text}.png`, mime: "image/png", size: 3 },
      ],
    });
  const keep = async (message: ChatsEntry["message"]): Promise<ChatsEntry> => {
    const kept = entry(message);

    history.push(kept);

    return kept;
  };
  const folder = tempFolder();

  history.push(says("look"));

  const turn = (cutOff: boolean): Turn => ({
    run: "run_1",
    input: "entry_1",
    chat: { id: "chat_1", folder, title: "t", created_at: "", updated_at: "", held: false },
    history: [...history],
    model: { provider: "fake", id: "m" },
    cutOff,
    lastEntry: (): IdEntry => history.at(-1)?.id ?? "entry_1",
    tools: async () => [],
    progress: () => undefined,
    retrying: () => undefined,
    reportJob: () => undefined,
    append: async (parts) => keep({ role: "assistant", parts }),
    spend: async () => undefined,
    compact: never,
    result: never,
    callTool: never,
    runTool: never,
    ask: never,
    askQuestions: never,
    async waitSteers(signal) {
      if (queued.length > 0) return;
      await Promise.race([
        arrived.promise,
        new Promise((_, reject) => signal.addEventListener("abort", reject, { once: true })),
      ]);
    },
    async take() {
      const taken = queued.splice(0);

      history.push(...taken);
      arrived = Promise.withResolvers();

      return taken;
    },
    attachment: async () => ({ mime: PNG.mime, base64: PNG.base64 }),
    readBlob: async (name) => blobs.get(name),
    async writeBlob(name, value) {
      blobs.set(name, value);
    },
    setTitle: async () => undefined,
    recordOutcome: never,
    hold: async () => async () => undefined,
    keepProcesses: async () => undefined,
  });

  return {
    forget: () => blobs.clear(),
    also(text: string) {
      queued.push(says(text));
      arrived.resolve();
    },
    async run(
      cutOff: boolean,
      agent: {
        readonly open?: () => Promise<unknown>;
        readonly prompt?: (input: AgentPrompt) => Promise<unknown>;
        readonly steer?: () => Promise<boolean>;
      },
      until?: Promise<unknown>,
      stops = false,
    ): Promise<AgentPrompt | undefined> {
      const prompts: AgentPrompt[] = [];
      const stop = new AbortController();
      const harness: Harness = {
        id: "fake",
        name: "Fake",
        detect: async () => ({ kind: "ready", models: [{ id: "m", name: "M", images: true }] }),
        async open({ signal }) {
          if (agent.open !== undefined) {
            await Promise.race([
              agent.open(),
              new Promise((_, reject) => {
                signal?.addEventListener("abort", reject, { once: true });
              }),
            ]);
          }

          return {
            id: "session",
            hasExited: false,
            configure: async () => undefined,
            async prompt(input, { writer }) {
              prompts.push(input);
              writer.text("On it.");
              void writer.flush();
              await agent.prompt?.(input);
            },
            steer: async () => agent.steer?.() ?? false,
            interrupt: async () => undefined,
            close: async () => undefined,
          };
        },
      };
      const engine = harnessEngine({ harnesses: [harness], log: () => undefined });
      const ran = engine.run(turn(cutOff), stop.signal);

      if (until === undefined || stops) {
        await until;
        if (stops) stop.abort(new Error("stopped"));
        await ran;
        await engine.close();
      } else {
        await until;
      }

      return prompts[0];
    },
  };
}

const image = (text: string) => ({ ...PNG, path: `/${text}.png` });

test.for([
  ["stopped", true],
  ["gone in a crash", false],
] as const)(
  "a message whose run was %s while the agent still opened is sent itself, with its image",
  async ([, stops]) => {
    const chat = cutOffChat();
    const opening = Promise.withResolvers<void>();
    const open = (): Promise<never> => {
      opening.resolve();

      return never();
    };

    await chat.run(false, { open }, opening.promise, stops);
    const again = await chat.run(true, {});

    expect(again).toEqual({ text: "look", images: [image("look")], context: undefined });
  },
);

test("a message the agent was given isn't sent again after a crash, but goes on", async () => {
  const chat = cutOffChat();
  const given = Promise.withResolvers<void>();
  const prompt = (): Promise<never> => {
    given.resolve();

    return never();
  };

  await chat.run(false, { prompt }, given.promise);

  expect(await chat.run(true, {})).toMatchObject({ text: GO_ON, images: [] });
});

test("a run an older engine left, which noted nothing, goes on", async () => {
  const chat = cutOffChat();
  const opening = Promise.withResolvers<void>();
  const open = (): Promise<never> => {
    opening.resolve();

    return never();
  };

  await chat.run(false, { open }, opening.promise);
  chat.forget();

  expect(await chat.run(true, {})).toMatchObject({ text: GO_ON, images: [] });
});

test.for([
  ["refused", false],
  ["taken", true],
] as const)(
  "after a crash, a message sent meanwhile comes with the go-on only when the agent had %s it",
  async ([, accepted]) => {
    const chat = cutOffChat();
    const steered = Promise.withResolvers<void>();

    await chat.run(
      false,
      {
        async prompt() {
          chat.also("and this");

          return never();
        },
        async steer() {
          setImmediate(() => setImmediate(steered.resolve));

          return accepted;
        },
      },
      steered.promise,
    );
    const again = await chat.run(true, {});

    expect(again?.text.startsWith(GO_ON)).toBe(true);
    expect(again?.text.endsWith("and this")).toBe(!accepted);
    expect(again?.images).toEqual(accepted ? [] : [image("and this")]);
    expect(again?.context?.includes("User: and this")).toBe(accepted);
  },
);
