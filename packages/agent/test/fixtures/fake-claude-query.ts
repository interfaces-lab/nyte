import { randomUUID } from "node:crypto";
import type { ModelInfo, Options, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { ClaudeQuery, ClaudeRun } from "../../src/harness/claude-code.ts";

/**
 * A stand-in for the Claude Agent SDK's `query`, yielding messages shaped as the real CLI's
 * (recorded from Claude Code 2.1.346). Each query is one session; what it was given is kept in
 * `sessions` for the test to read.
 *
 * What a prompt does depends on its last line: `hold` runs a command that waits until the test
 * releases it, `sleep` runs one that waits for an interrupt, `fail` ends in an API error, and
 * anything else thinks, says a line, runs `echo hi` and answers with what it was asked.
 */
export const FAKE_CLAUDE_MODELS: ModelInfo[] = [
  {
    value: "haiku",
    displayName: "Haiku 5.5",
    description: "Fastest for quick answers",
    supportsEffort: true,
    supportedEffortLevels: ["low", "medium", "high"],
  },
  {
    value: "opus",
    displayName: "Opus 5.5",
    description: "For complex work",
    supportsEffort: true,
    supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"],
  },
];

export interface FakeClaudeSession {
  readonly id: string;
  readonly options: Options;
  /** The text of each user message the session took, in order. */
  readonly prompts: string[];
  readonly models: (string | undefined)[];
  readonly efforts: unknown[];
  interrupts: number;
  closed: boolean;
  /** Resolves once the session is closed. */
  readonly closing: Promise<void>;
  /** Resolves once the session has taken `count` user messages. */
  took(count: number): Promise<void>;
}

export interface FakeClaude {
  readonly query: ClaudeQuery;
  readonly sessions: FakeClaudeSession[];
  /** Resolves when a `hold` or `sleep` command starts, with the session it runs in. */
  waiting(): Promise<FakeClaudeSession>;
  /** Lets the command a `hold` prompt runs end. */
  release(): void;
}

interface Channel {
  readonly values: AsyncIterable<unknown>;
  push(value: unknown): void;
  end(): void;
}

function channel(): Channel {
  const queued: unknown[] = [];
  let wake = Promise.withResolvers<void>();
  let ended = false;

  async function* values(): AsyncGenerator {
    for (;;) {
      if (queued.length > 0) {
        yield queued.shift();

        continue;
      }

      if (ended) return;
      await wake.promise;
      wake = Promise.withResolvers<void>();
    }
  }

  return {
    values: values(),
    push(value) {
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

  if (typeof content === "string") return content;

  return content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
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
      models: [],
      efforts: [],
      interrupts: 0,
      closed: false,
      closing: closed.promise,
      took: (count) =>
        session.prompts.length >= count
          ? Promise.resolve()
          : new Promise((resolve) => takers.push({ count, resolve })),
    };
    const out = channel();
    let interrupted = Promise.withResolvers<void>();
    let messages = 0;
    let costSoFar = 0;

    sessions.push(session);

    const base = (): { session_id: string; uuid: string } => ({
      session_id: session.id,
      uuid: randomUUID(),
    });

    const stream = (event: unknown): void =>
      out.push({ type: "stream_event", event, parent_tool_use_id: null, ...base() });

    const startMessage = (): string => {
      const id = `msg_${session.id}_${++messages}`;

      stream({
        type: "message_start",
        message: { id, type: "message", role: "assistant", content: [] },
      });

      return id;
    };

    const assistant = (id: string, content: unknown[]): void =>
      out.push({
        type: "assistant",
        message: { id, type: "message", role: "assistant", model: options.model, content },
        parent_tool_use_id: null,
        ...base(),
      });

    const says = (kind: "text" | "thinking", text: string): void => {
      const id = startMessage();

      stream({ type: "content_block_start", index: 0, content_block: { type: kind, [kind]: "" } });
      stream({
        type: "content_block_delta",
        index: 0,
        delta:
          kind === "text"
            ? { type: "text_delta", text }
            : { type: "thinking_delta", thinking: text },
      });
      assistant(id, [
        kind === "text"
          ? { type: "text", text }
          : { type: "thinking", thinking: text, signature: "sig" },
      ]);
      stream({ type: "content_block_stop", index: 0 });
      stream({ type: "message_stop" });
    };

    const runs = (command: string): string => {
      const id = startMessage();
      const call = `toolu_${randomUUID().replaceAll("-", "")}`;

      stream({
        type: "content_block_start",
        index: 0,
        content_block: { type: "tool_use", id: call, name: "Bash", input: {} },
      });
      stream({
        type: "content_block_delta",
        index: 0,
        delta: { type: "input_json_delta", partial_json: JSON.stringify({ command }) },
      });
      assistant(id, [{ type: "tool_use", id: call, name: "Bash", input: { command } }]);
      stream({ type: "content_block_stop", index: 0 });

      return call;
    };

    const result = (call: string, text: string, isError = false): void =>
      out.push({
        type: "user",
        message: {
          role: "user",
          content: [{ tool_use_id: call, type: "tool_result", content: text, is_error: isError }],
        },
        parent_tool_use_id: null,
        tool_use_result: { stdout: text, stderr: "" },
        ...base(),
      });

    const ends = (answered: string[], fields: Record<string, unknown>): void => {
      costSoFar += 0.001;
      out.push({
        type: "result",
        subtype: "success",
        is_error: false,
        num_turns: 1,
        result: "",
        stop_reason: "end_turn",
        total_cost_usd: costSoFar,
        usage: {
          input_tokens: 10,
          output_tokens: 5,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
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
        permission_denials: [],
        ...fields,
        ...base(),
      });
    };

    const answer = async (message: SDKUserMessage): Promise<void> => {
      const text = readText(message).split("\n").at(-1) ?? "";
      const answered = message.uuid === undefined ? [] : [message.uuid];

      if (text.includes("fail")) {
        const id = startMessage();

        out.push({
          type: "assistant",
          message: {
            id,
            type: "message",
            role: "assistant",
            content: [{ type: "text", text: "API Error: 529 Overloaded" }],
          },
          parent_tool_use_id: null,
          error: "overloaded",
          ...base(),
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
          ends(answered, {});

          return;
        }

        await interrupted.promise;
        interrupted = Promise.withResolvers<void>();
        result(call, "Interrupted", true);
        out.push({
          type: "user",
          message: {
            role: "user",
            content: [{ type: "text", text: "[Request interrupted by user]" }],
          },
          parent_tool_use_id: null,
          ...base(),
        });
        ends(answered, {
          subtype: "error_during_execution",
          is_error: true,
          errors: ["[ede_diagnostic] result_type=user"],
          terminal_reason: "aborted_streaming",
        });

        return;
      }

      says("thinking", "Let me run it.");
      says("text", "Running it.");
      const call = runs("echo hi");

      result(call, "hi");
      says("text", `Answered: ${text}`);
      ends(answered, {});
    };

    void (async () => {
      out.push({
        type: "system",
        subtype: "init",
        cwd: options.cwd,
        model: options.model,
        permissionMode: options.permissionMode,
        tools: ["Bash", "Read", "Edit"],
        mcp_servers: [],
        ...base(),
      });

      const taken: SDKUserMessage[] = [];
      let arrived = Promise.withResolvers<void>();
      let read = false;

      void (async () => {
        for await (const message of prompt) {
          session.prompts.push(readText(message));
          for (const taker of takers.filter((waiting) => session.prompts.length >= waiting.count)) {
            taker.resolve();
          }
          takers = takers.filter((waiting) => session.prompts.length < waiting.count);
          taken.push(message);
          arrived.resolve();
        }
        read = true;
        arrived.resolve();
      })();

      for (;;) {
        const message = taken.shift();

        if (message !== undefined) {
          await answer(message);

          continue;
        }

        if (read) break;
        await arrived.promise;
        arrived = Promise.withResolvers<void>();
      }
      out.end();
    })();

    const run: ClaudeRun = {
      [Symbol.asyncIterator]: () => out.values[Symbol.asyncIterator](),

      async interrupt() {
        session.interrupts += 1;
        interrupted.resolve();

        return { still_queued: [] };
      },

      async setModel(model) {
        session.models.push(model);
      },

      async applyFlagSettings(settings) {
        session.efforts.push(settings.effortLevel);
      },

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
