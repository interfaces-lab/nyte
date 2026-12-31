"use strict";

const { appendFileSync, mkdirSync, rmSync, writeFileSync } = require("node:fs");
const path = require("node:path");

const log = (entry) => {
  const file = process.env.FAKE_CURSOR_LOG;

  if (file !== undefined) {
    appendFileSync(file, `${JSON.stringify({ pid: process.pid, ...entry })}\n`);
  }
};

const named = (name, message, extra = {}) => Object.assign(new Error(message), { name }, extra);
const tick = () => new Promise((resolve) => setImmediate(resolve));
let agents = 0;

function createRun(id) {
  const done = Promise.withResolvers();
  let cancelled = false;
  let steered;

  return {
    run: {
      wait: () => done.promise,
      async cancel() {
        log({ call: "cancel", run: id });
        cancelled = true;
        done.resolve({ id, status: "cancelled" });
      },
      async steer(text) {
        if (steered === undefined) return "revert_to_followup";
        steered(text);

        return "complete_delivered";
      },
    },
    resolve: (result) => {
      if (!cancelled) done.resolve({ id, ...result });
    },
    reject: done.reject,
    waitForSteer: () =>
      new Promise((resolve) => {
        steered = resolve;
      }),
  };
}

const SCRIPTS = {
  hello: async (emit) => {
    emit({ type: "thinking-delta", text: "Thinking it over." });
    emit({ type: "text-delta", text: "Hello" });
    emit({ type: "text-delta", text: " there." });
    emit({
      type: "turn-ended",
      usage: { inputTokens: 10, outputTokens: 4, cacheReadTokens: 2, cacheWriteTokens: 1 },
    });

    return { status: "finished", result: "Hello there." };
  },

  wait: async (emit, { waitForSteer }) => {
    emit({ type: "text-delta", text: "Working." });
    const text = await waitForSteer();

    emit({ type: "text-delta", text: ` Steered: ${text}` });

    return { status: "finished", result: "steered" };
  },

  background: async (emit, { waitForSteer }) => {
    const { SubagentHost } = require("./dist/cjs/858.js");
    const host = new SubagentHost();
    const toolCall = { type: "task", args: { description: "Scout", prompt: "Look" } };
    const value = { isBackground: true, agentId: "agent-scout" };

    host.sessions.set("agent-scout", { toolCallId: "task" });
    emit({ type: "tool-call-started", callId: "task", modelCallId: "m", toolCall });
    emit({
      type: "tool-call-completed",
      callId: "task",
      modelCallId: "m",
      toolCall: { ...toolCall, result: { status: "success", value } },
    });
    await host.executeSubagentOnce({}, "agent-scout", { says: "Looking." }, { toolCallId: "task" });
    emit({ type: "text-delta", text: "Working." });
    await waitForSteer();
    await host.registerBackgroundRun("agent-scout", Promise.resolve({ status: "completed" }));
    emit({ type: "text-delta", text: " Told." });
    await waitForSteer();

    return { status: "finished", result: "" };
  },

  transport: async (emit) => {
    emit({ type: "text-delta", text: "Error: ConnectError: [unavailable] upstream went away" });

    return { status: "finished", result: "" };
  },

  blocked: async (emit, { options }) => {
    if (options.mcpServers !== undefined) {
      throw named("UnknownAgentError", "The run was refused.", {
        cause: named("InlineMcpServersBlockedError", "Team policy blocks nyte.", {
          servers: [{ name: "nyte" }],
        }),
      });
    }
    emit({ type: "text-delta", text: "Without tools." });

    return { status: "finished", result: "" };
  },

  result: async () => ({ status: "finished", result: "Only the result." }),
};

function scriptFor(text) {
  const [word, detail = ""] = text.split(":");

  if (word === "fail") {
    return async () => ({
      status: "error",
      error: { message: `Failed with ${detail}.`, code: detail },
    });
  }
  if (word === "throw") {
    return async () => {
      throw named(
        detail,
        `${detail} happened.`,
        detail === "AuthenticationError" ? { status: 401 } : {},
      );
    };
  }
  if (word === "leak") {
    return async (emit) => {
      leak(detail);
      await tick();
      emit({ type: "text-delta", text: "Leaked." });

      return { status: "finished", result: "" };
    };
  }

  return SCRIPTS[word] ?? SCRIPTS.hello;
}

function leak(kind) {
  const reasons = {
    shell: () =>
      Object.assign(new Error("spawn zsh ENOENT"), {
        syscall: "spawn zsh",
        code: "ENOENT",
        spawnargs: ["-c", "dump_zsh_state"],
      }),
    closed: () => named("WriteIterableClosedError", "closed"),
    stall: () =>
      Object.assign(named("AbortError", "stalled"), {
        stack: "AbortError: stalled\n    at Timeout.onStall (sdk.js:1:1)",
      }),
    other: () => new Error("an unexpected rejection"),
  };

  void Promise.reject(reasons[kind]());
}

function createAgent(agentId) {
  return {
    agentId,
    async send(message, sendOptions) {
      const text = typeof message === "string" ? message : message.text;

      log({
        call: "send",
        agent: agentId,
        text,
        model: sendOptions.model,
        mcp: Object.keys(sendOptions.mcpServers ?? {}),
        images: typeof message === "string" ? 0 : message.images.length,
      });
      const created = createRun(`run-${agentId}-${Date.now()}`);
      const emit = (update) => void sendOptions.onDelta?.({ update });

      void Promise.resolve()
        .then(() =>
          scriptFor(text.split("\n").at(-1).trim())(emit, {
            options: sendOptions,
            waitForSteer: created.waitForSteer,
          }),
        )
        .then(created.resolve, created.reject);

      return created.run;
    },
    async summarize() {
      log({ call: "summarize", agent: agentId });
      const created = createRun(`summary-${agentId}`);

      created.resolve({ status: "finished", result: "summarized" });

      return created.run;
    },
    close() {},
  };
}

class FileCredentialStore {
  constructor(file) {
    this.file = file;
  }

  async save(credentials) {
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(credentials));
  }

  async clear() {
    rmSync(this.file, { force: true });
  }
}

class InMemoryCredentialStore {
  async load() {
    return this.credentials;
  }

  async save(credentials) {
    this.credentials = credentials;
  }
}

function JsonlLocalAgentStore(root) {
  log({ call: "store", kind: "jsonl", root });
}

const SqliteLocalAgentStore = {
  async open() {
    if (process.env.FAKE_CURSOR_NO_SQLITE === "1") throw new Error("node:sqlite is missing");

    return { dispose: async () => undefined };
  },
};

module.exports = {
  Agent: {
    async create(options) {
      log({
        call: "create",
        apiKey: options.apiKey,
        model: options.model,
        local: { ...options.local, store: undefined },
      });

      return createAgent(`agent-${++agents}`);
    },
    async resume(agentId) {
      log({ call: "resume", agentId });
      if (agentId.startsWith("gone")) throw named("AgentNotFoundError", `No agent ${agentId}.`);

      return createAgent(agentId);
    },
  },
  Cursor: {
    configure(options) {
      log({ call: "configure", options });
    },
    auth: {
      async login({ onLoginUrl, store, signal, apiKeyName }) {
        log({ call: "login", apiKeyName });
        onLoginUrl("https://cursor.test/login/abc");
        if (process.env.FAKE_CURSOR_LOGIN === "nokey") {
          throw named(
            "CursorSdkError",
            "Login succeeded, but creating an SDK API key failed: forbidden",
          );
        }
        if (process.env.FAKE_CURSOR_LOGIN === "hang") {
          await new Promise((_resolve, reject) =>
            signal.addEventListener(
              "abort",
              () => reject(named("AuthenticationError", "Login failed or timed out")),
              { once: true },
            ),
          );
        }
        await store.save({
          version: 1,
          backendUrl: "https://api2.cursor.sh",
          apiKey: "grok_signed_in",
          createdAtMs: Date.now(),
          apiKeyExpiresAtMs: Date.now() + 86_400_000,
          email: "owner@example.com",
        });

        return {
          apiKey: "grok_signed_in",
          email: "owner@example.com",
          apiKeyExpiresAtMs: Date.now() + 86_400_000,
        };
      },
      async logout({ store }) {
        log({ call: "logout" });
        await store.clear();
      },
    },
  },
  FileCredentialStore,
  InMemoryCredentialStore,
  JsonlLocalAgentStore,
  SqliteLocalAgentStore,
};
