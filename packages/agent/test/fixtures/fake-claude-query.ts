import { randomUUID } from "node:crypto";
import type { ModelInfo, Options, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { ClaudeQuery, ClaudeRun } from "../../src/harness/claude-code.ts";

export const FAKE_CLAUDE_MODELS: ModelInfo[] = [
  {
    value: "haiku",
    displayName: "Haiku 5.5",
    description: "Fastest for quick answers",
    supportedEffortLevels: ["low", "medium", "high"],
  },
  {
    value: "opus",
    displayName: "Opus 5.5",
    description: "For complex work",
    supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"],
  },
];

export interface FakeClaudeSession {
  readonly id: string;
  readonly options: Options;
  readonly prompts: string[];
  interrupts: number;
  closed: boolean;
  readonly closing: Promise<void>;
  took(count: number): Promise<void>;
}

export interface FakeClaude {
  readonly query: ClaudeQuery;
  readonly sessions: FakeClaudeSession[];
  waiting(): Promise<FakeClaudeSession>;
  release(): void;
}

function channel<Value>() {
  const queued: Value[] = [];
  let wake = Promise.withResolvers<void>();
  let ended = false;

  return {
    values: (async function* (): AsyncGenerator<Value> {
      for (;;) {
        for (let next = queued.shift(); next !== undefined; next = queued.shift()) yield next;
        if (ended) return;
        await wake.promise;
        wake = Promise.withResolvers<void>();
      }
    })(),
    push(value: Value) {
      queued.push(value);
      wake.resolve();
    },
    end() {
      ended = true;
      wake.resolve();
    },
  };
}

function readText(message: SDKUserMessage): string {
  const content = message.message.content;

  return typeof content === "string"
    ? content
    : content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
}

export function fakeClaude(): FakeClaude {
  const sessions: FakeClaudeSession[] = [];
  let waiters: ((session: FakeClaudeSession) => void)[] = [];
  let released = Promise.withResolvers<void>();

  const query: ClaudeQuery = ({ prompt, options }) => {
    const closed = Promise.withResolvers<void>();
    let takers: { readonly count: number; readonly resolve: () => void }[] = [];
    const session: FakeClaudeSession = {
      id: options.resume ?? `session-${randomUUID()}`,
      options,
      prompts: [],
      interrupts: 0,
      closed: false,
      closing: closed.promise,
      took: (count) =>
        session.prompts.length >= count
          ? Promise.resolve()
          : new Promise((resolve) => takers.push({ count, resolve })),
    };
    const out = channel<unknown>();
    const incoming = channel<SDKUserMessage>();
    let interrupted = Promise.withResolvers<void>();
    let messages = 0;
    let costSoFar = 0;

    sessions.push(session);

    const push = (event: Record<string, unknown>): void =>
      out.push({ session_id: session.id, parent_tool_use_id: null, ...event });
    const stream = (event: unknown): void => push({ type: "stream_event", event });
    const startMessage = (): string => {
      const id = `msg_${session.id}_${++messages}`;

      stream({ type: "message_start", message: { id } });

      return id;
    };

    const says = (kind: "text" | "thinking", text: string): void => {
      const id = startMessage();
      const delta =
        kind === "text" ? { type: "text_delta", text } : { type: "thinking_delta", thinking: text };
      const block = kind === "text" ? { type: "text", text } : { type: "thinking", thinking: text };

      stream({ type: "content_block_delta", delta });
      push({ type: "assistant", message: { id, content: [block] } });
    };

    const runs = (command: string): string => {
      const id = startMessage();
      const call = `toolu_${randomUUID().replaceAll("-", "")}`;

      stream({
        type: "content_block_start",
        content_block: { type: "tool_use", id: call, name: "Bash" },
      });
      push({
        type: "assistant",
        message: {
          id,
          content: [{ type: "tool_use", id: call, name: "Bash", input: { command } }],
        },
      });

      return call;
    };

    const result = (call: string, text: string, isError = false): void =>
      push({
        type: "user",
        message: {
          content: [{ type: "tool_result", tool_use_id: call, content: text, is_error: isError }],
        },
      });

    const ends = (answered: string[], fields: Record<string, unknown> = {}): void => {
      costSoFar += 0.001;
      push({
        type: "result",
        subtype: "success",
        is_error: false,
        total_cost_usd: costSoFar,
        model_usage_since_last_result: {
          [options.model ?? "default"]: {
            inputTokens: 10,
            outputTokens: 5,
            cacheReadInputTokens: 2,
            cacheCreationInputTokens: 1,
            costUSD: 0.001,
          },
        },
        user_message_uuids: answered,
        user_message_uuid: answered.at(-1),
        queued_turn_count: 0,
        ...fields,
      });
    };

    const answer = async (message: SDKUserMessage): Promise<void> => {
      const text = readText(message).split("\n").at(-1) ?? "";
      const answered = message.uuid === undefined ? [] : [message.uuid];

      if (text.includes("fail")) {
        push({
          type: "assistant",
          message: { id: startMessage(), content: [] },
          error: "overloaded",
        });
        ends(answered, {
          is_error: true,
          result: "API Error: 529 Overloaded",
          api_error_status: 529,
        });

        return;
      }

      if (text.includes("hold") || text.includes("sleep")) {
        const holding = text.includes("hold");
        const call = runs(holding ? "hold" : "sleep 60");

        for (const waiter of waiters) waiter(session);
        waiters = [];

        if (holding) {
          await released.promise;
          released = Promise.withResolvers<void>();
          result(call, "held");
          says("text", "Held.");
          ends(answered);

          return;
        }

        await interrupted.promise;
        interrupted = Promise.withResolvers<void>();
        result(call, "Interrupted", true);
        ends(answered, {
          subtype: "error_during_execution",
          is_error: true,
          errors: ["[ede_diagnostic] result_type=user"],
        });

        return;
      }

      says("thinking", "Let me run it.");
      says("text", "Running it.");
      result(runs("echo hi"), "hi");
      says("text", `Answered: ${text}`);
      ends(answered);
    };

    void (async () => {
      for await (const message of prompt) {
        session.prompts.push(readText(message));
        for (const taker of takers) if (session.prompts.length >= taker.count) taker.resolve();
        takers = takers.filter((waiting) => session.prompts.length < waiting.count);
        incoming.push(message);
      }
      incoming.end();
    })();

    void (async () => {
      push({ type: "system", subtype: "init" });
      for await (const message of incoming.values) await answer(message);
      out.end();
    })();

    const run: ClaudeRun = {
      [Symbol.asyncIterator]: () => out.values[Symbol.asyncIterator](),
      async interrupt() {
        session.interrupts += 1;
        interrupted.resolve();

        return { still_queued: [] };
      },
      async setModel() {},
      async applyFlagSettings() {},
      async initializationResult() {
        return { models: FAKE_CLAUDE_MODELS };
      },
      close() {
        session.closed = true;
        closed.resolve();
        interrupted.resolve();
        out.end();
      },
    };

    return run;
  };

  return {
    query,
    sessions,
    waiting: () => new Promise((resolve) => waiters.push(resolve)),
    release: () => released.resolve(),
  };
}
