import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HookInput, ModelInfo, Options, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { ClaudeQuery, ClaudeRun } from "../../src/harness/claude-code.ts";
import { record, str } from "../../src/read.ts";
import { callNyteTool } from "./nyte-tool.ts";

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
    supportsFastMode: true,
  },
];

export interface FakeClaudeSession {
  readonly id: string;
  readonly options: Options;
  readonly prompts: string[];
  interrupts: number;
  closed: boolean;
  readonly closing: Promise<void>;
  readonly stoppedTasks: string[];
  readonly settings: unknown[];
  took(count: number): Promise<void>;
  /** Sends what Claude Code sends on its own, with no message to answer. */
  sends(...events: Record<string, unknown>[]): void;
  /** Calls the host's hooks as Claude Code does, before it sends the result they are about. */
  hook(input: HookInput): Promise<void>;
  /** Starts a turn nobody prompted, as Claude does when a subagent reports. */
  wakes(text: string, fields?: Record<string, unknown>): void;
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
    : content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
}

export function fakeClaude(): FakeClaude {
  const sessions: FakeClaudeSession[] = [];
  let waiters: ((session: FakeClaudeSession) => void)[] = [];
  let released = Promise.withResolvers<void>();
  let used = 0;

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
      stoppedTasks: [],
      settings: [],
      sends: (...events) => events.forEach(push),
      async hook(input) {
        const matchers = options.hooks?.[input.hook_event_name] ?? [];

        for (const hook of matchers.flatMap((matcher) => matcher.hooks)) {
          await hook(input, undefined, { signal: new AbortController().signal });
        }
      },
      wakes(text, fields = {}) {
        push({ type: "system", subtype: "init" });
        says("text", text);
        ends([], { origin: { kind: "task-notification" }, ...fields });
      },
      took: (count) =>
        session.prompts.length >= count
          ? Promise.resolve()
          : new Promise((resolve) => takers.push({ count, resolve })),
    };
    const out = channel<unknown>();
    const incoming = channel<SDKUserMessage>();
    const queued = new Set<string | undefined>();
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

    const uses = (name: string, input: Record<string, unknown>, parent?: string): string => {
      const id = startMessage();
      const call = `toolu_${randomUUID().replaceAll("-", "")}`;

      if (parent === undefined) {
        stream({
          type: "content_block_start",
          content_block: { type: "tool_use", id: call, name },
        });
      }
      push({
        type: "assistant",
        message: { id, content: [{ type: "tool_use", id: call, name, input }] },
        ...(parent === undefined ? {} : { parent_tool_use_id: parent, agent_id: "task_look" }),
      });

      return call;
    };

    const runs = (command: string): string => uses("Bash", { command });

    const result = (
      call: string,
      text: string,
      isError = false,
      extra: Record<string, unknown> = {},
    ): void =>
      push({
        type: "user",
        message: {
          content: [{ type: "tool_result", tool_use_id: call, content: text, is_error: isError }],
        },
        ...extra,
      });

    const edits = (): void => {
      const cwd = options.cwd ?? ".";
      const notes = join(cwd, "notes.txt");
      const originalFile = readFileSync(notes, "utf8");
      const oldString = "beta $& gamma";
      const newString = "BETA $1 $&";
      const edited = originalFile.split(oldString).join(newString);

      writeFileSync(notes, edited);
      result(
        uses("Edit", { file_path: notes, old_string: oldString, new_string: newString }),
        "The file notes.txt has been updated.",
        false,
        {
          tool_use_result: {
            filePath: notes,
            oldString,
            newString,
            originalFile,
            structuredPatch: [],
            userModified: false,
            replaceAll: false,
          },
        },
      );

      const created = join(cwd, "created.txt");

      writeFileSync(created, "made\n");
      result(uses("Write", { file_path: created, content: "made\n" }), "File created", false, {
        tool_use_result: {
          type: "create",
          filePath: created,
          content: "made\n",
          structuredPatch: [],
          originalFile: null,
        },
      });

      const failed = uses("Edit", { file_path: notes, old_string: "nope", new_string: "x" });

      result(failed, "String to replace not found in file.", true, {
        tool_use_result: "Error: String to replace not found in file.",
      });
    };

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

      if (text.startsWith("delegate ")) {
        const input: unknown = JSON.parse(text.slice("delegate ".length));
        const server = record(options.mcpServers?.["nyte"]);
        const call = uses("mcp__nyte__delegate", record(input) ?? {});
        const report = await callNyteTool(
          {
            url: str(server?.["url"]) ?? "",
            authorization: str(record(server?.["headers"])?.["Authorization"]) ?? "",
          },
          "delegate",
          input,
          { "claudecode/toolUseId": call },
        );

        result(call, report);
        says("text", `The report: ${report}`);
        ends(answered);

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
          if (text.includes("break")) {
            ends(answered, {
              subtype: "error_during_execution",
              is_error: true,
              result: "API Error: 529 Overloaded",
              queued_turn_count: session.prompts.length - 1,
            });

            return;
          }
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

      if (text.includes("wait for the next message")) {
        await Promise.race([session.took(session.prompts.length + 1), closed.promise]);
        if (session.closed) return;
        says("text", "Answered the message before.");
        ends(answered);

        return;
      }

      if (text.includes("nyte tool")) {
        result(uses("mcp__nyte__thread_list", {}), "no threads");
        says("text", "Listed.");
        ends(answered);

        return;
      }

      if (text.startsWith("/compact")) {
        push({ type: "system", subtype: "status", status: "compacting" });
        push({ type: "system", subtype: "compact_boundary", compact_metadata: {} });
        push({
          type: "user",
          isSynthetic: true,
          message: {
            role: "user",
            content: `This session is being continued.\n\nSummary:\nWhat Claude kept: ${text}\n\nIf you need specific details from before compaction, read the transcript.`,
          },
        });
        ends(answered);

        return;
      }

      if (text.includes("run agents")) {
        for (const [task, title] of [
          ["task_a", "Parser"],
          ["task_b", "Wrapper"],
        ] as const) {
          const call = uses("Agent", {
            description: title,
            prompt: `Work on the ${title}`,
            run_in_background: true,
          });

          push({
            type: "system",
            subtype: "task_started",
            task_id: task,
            task_type: "local_agent",
            tool_use_id: call,
            description: title,
            prompt: `Work on the ${title}`,
            is_backgrounded: true,
          });
          result(call, "Async agent launched successfully. agentId: secret", false, {
            tool_use_result: { isAsync: true, status: "async_launched" },
          });
        }
        says("text", "Both are working.");
        ends(answered);

        return;
      }

      if (text.includes("leave work")) {
        const command = uses("Bash", { command: "sleep 60", run_in_background: true });
        const workflow = uses("Workflow", { script: "..." });

        push({
          type: "system",
          subtype: "background_tasks_changed",
          tasks: [
            { task_id: "task_cmd", task_type: "local_bash", description: "Dev server" },
            { task_id: "task_flow", task_type: "local_workflow", description: "Check it all" },
            { task_id: "task_quiet", task_type: "monitor", description: "Watcher", ambient: true },
          ],
        });
        push({
          type: "system",
          subtype: "task_started",
          task_id: "task_flow",
          task_type: "local_workflow",
          tool_use_id: workflow,
          description: "Check it all",
        });
        result(command, "Command running in background with ID: task_cmd.");
        result(workflow, "Workflow launched in background.", false, {
          tool_use_result: {
            status: "async_launched",
            taskId: "task_flow",
            taskType: "local_workflow",
            transcriptDir: options.cwd,
          },
        });
        if (text.includes("then wait")) {
          for (const waiter of waiters) waiter(session);
          waiters = [];
          await interrupted.promise;
          interrupted = Promise.withResolvers<void>();
          ends(answered, { subtype: "error_during_execution", is_error: true });

          return;
        }
        says("text", "They are going.");
        ends(answered);

        return;
      }

      if (text.includes("shell edit")) {
        const notes = join(options.cwd ?? ".", "notes.txt");
        const id = startMessage();
        const call = "toolu_shell_edit";
        const command = "python3 fix.py";

        stream({
          type: "content_block_start",
          index: 1,
          content_block: { type: "tool_use", id: call, name: "Bash" },
        });
        for (const partial_json of ['{"comm', 'and": "python3', ' fix.py"', ', "descr']) {
          stream({
            type: "content_block_delta",
            index: 1,
            delta: { type: "input_json_delta", partial_json },
          });
        }
        for (const waiter of waiters) waiter(session);
        waiters = [];
        await released.promise;
        released = Promise.withResolvers<void>();
        push({
          type: "assistant",
          message: {
            id,
            content: [
              { type: "tool_use", id: call, name: "Bash", input: { command, description: "Fix" } },
            ],
          },
        });
        writeFileSync(notes, "alpha\nBETA\ngamma\n");
        result(call, "", false, {
          tool_use_result: {
            stdout: "",
            stderr: "",
            bashEditDiff: {
              files: [
                {
                  filePath: notes,
                  hunks: [
                    {
                      oldStart: 1,
                      oldLines: 3,
                      newStart: 1,
                      newLines: 3,
                      lines: [" alpha", "-beta", "+BETA", " gamma"],
                    },
                  ],
                },
              ],
              moreFiles: 0,
              screened: false,
            },
          },
        });
        ends(answered);

        return;
      }

      if (text.includes("edit notes")) {
        edits();
        says("text", "Edited.");
        ends(answered);

        return;
      }

      if (text.includes("subagent")) {
        const cwd = options.cwd ?? ".";
        const task = uses("Task", { description: "Look around", prompt: "Read the app" });

        push({
          type: "system",
          subtype: "task_started",
          task_id: "task_look",
          task_type: "local_agent",
          tool_use_id: task,
          description: "Look around",
          prompt: "Read the app",
          is_backgrounded: false,
        });
        const read = uses("Read", { file_path: join(cwd, "src", "app.ts") }, task);

        push({
          type: "user",
          parent_tool_use_id: task,
          agent_id: "task_look",
          message: { content: [{ type: "tool_result", tool_use_id: read, content: "the app" }] },
        });
        push({
          type: "assistant",
          parent_tool_use_id: task,
          agent_id: "task_look",
          message: { content: [{ type: "text", text: "Looked around." }] },
        });
        for (const waiter of waiters) waiter(session);
        waiters = [];
        await released.promise;
        released = Promise.withResolvers<void>();
        result(task, "Looked around.");
        ends(answered);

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
        queued.add(message.uuid);
        incoming.push(message);
      }
      incoming.end();
    })();

    void (async () => {
      push({ type: "system", subtype: "init" });
      for await (const message of incoming.values) {
        if (queued.delete(message.uuid)) await answer(message);
      }
      out.end();
    })();

    const run: ClaudeRun = {
      [Symbol.asyncIterator]: () => out.values[Symbol.asyncIterator](),
      async interrupt() {
        session.interrupts += 1;
        setImmediate(interrupted.resolve);

        return { still_queued: [...queued].flatMap((uuid) => uuid ?? []) };
      },
      cancelAsyncMessage: async (uuid) => queued.delete(uuid),
      async usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET() {
        return {
          subscription_type: "max",
          rate_limits: {
            five_hour: null,
            seven_day: { utilization: (used += 1), resets_at: null },
          },
        };
      },
      async stopTask(task) {
        session.stoppedTasks.push(task);
      },
      async setModel() {},
      async applyFlagSettings(settings) {
        session.settings.push(settings);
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
