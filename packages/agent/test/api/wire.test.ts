import { afterEach, expect, test } from "vitest";
import { APIS } from "@nyte-ai/ai/model";
import type { Api, Model } from "@nyte-ai/ai/model";
import type { AssistantMessage, Auth, DeltaKind, ModelRequest, Wire } from "../../src/api/types.ts";
import { anthropicWire } from "../../src/api/wire/anthropic.ts";
import { completionsWire } from "../../src/api/wire/completions.ts";
import { responsesWire } from "../../src/api/wire/responses.ts";
import { dig, fakeProvider } from "./fake-provider.ts";
import type { Asked, FakeProvider, Reply } from "./fake-provider.ts";

interface RecordedDelta {
  readonly kind: DeltaKind;
  readonly index: number;
  readonly text: string;
}

const wiresByApi: Readonly<Record<Api, Wire>> = {
  "anthropic-messages": anthropicWire(fetch),
  "openai-responses": responsesWire(fetch),
  "openai-completions": completionsWire(fetch),
};

let provider: FakeProvider | undefined;

afterEach(async () => {
  await provider?.close();
  provider = undefined;
});

async function serving(answer: (asked: Asked) => Reply): Promise<FakeProvider> {
  provider = await fakeProvider(answer);
  return provider;
}

const model = (api: Api, url: string, changes: Partial<Model> = {}): Model => ({
  id: "wide-1",
  name: "Wide",
  provider: "acme",
  api,
  baseUrl: `${url}/v1`,
  reasoning: true,
  thinkingLevelMap: { off: null, minimal: null, xhigh: "xhigh" },
  input: ["text", "image"],
  cost: { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  contextWindow: 200_000,
  maxTokens: 32_000,
  ...changes,
});

const KEYED: Auth = { via: "api_key", key: "sk-test", headers: { "x-team": "nyte" } };

const request = (changes: Partial<ModelRequest> = {}): ModelRequest => ({
  system: "Be brief.",
  messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }],
  tools: [
    {
      name: "shell",
      description: "Run a command.",
      input: { properties: { command: { type: "string" } } },
    },
  ],
  ...changes,
});

async function answer(
  api: Api,
  targetModel: Model,
  asked: ModelRequest,
  auth: Auth = KEYED,
  signal = new AbortController().signal,
): Promise<{ readonly deltas: RecordedDelta[]; readonly message: AssistantMessage }> {
  const deltas: RecordedDelta[] = [];
  const message = await wiresByApi[api](targetModel, asked, auth, signal, (kind, index, text) => {
    deltas.push({ kind, index, text });
  });
  return { deltas, message };
}

const streamed = (deltas: readonly RecordedDelta[], kind: "text" | "thinking"): string =>
  deltas.flatMap((delta) => (delta.kind === kind ? [delta.text] : [])).join("");

test.each(APIS)(
  "%s: streams text and thinking with cost, sends images, and replays tool results",
  async (api) => {
    const fake = await serving((asked) =>
      asked.last === "tool"
        ? { text: `The tool said: ${asked.said}` }
        : {
            thinking: "Let me think.",
            text: "Running it.",
            calls: [{ id: "call_1", name: "shell", input: { command: "ls -a" } }],
            usage: { input: 1000, output: 200, cached: 400 },
          },
    );
    const targetModel = model(api, fake.url);
    const initial = request({
      thinking: "high",
      session: "chat_1",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "hello" },
            { type: "image", mime: "image/png", base64: "aGk=" },
          ],
        },
      ],
    });
    const first = await answer(api, targetModel, initial);

    expect(streamed(first.deltas, "thinking")).toBe("Let me think.");
    expect(streamed(first.deltas, "text")).toBe("Running it.");
    const [start, ...input] = first.deltas.filter(({ kind }) => kind === "tool_input");
    expect(start?.text).toBe("");
    expect(input.map(({ text }) => text).join("")).toBe('{"command":"ls -a"}');
    expect(first.message.failure).toBeUndefined();
    expect(first.message).toMatchObject({
      stop: "stop",
      provider: "acme",
      api,
      model: "wide-1",
      content: [
        { type: "thinking", text: "Let me think." },
        { type: "text", text: "Running it." },
        { type: "tool_call", id: "call_1", name: "shell", input: { command: "ls -a" } },
      ],
      usage: {
        input: 600,
        output: 200,
        cacheRead: 400,
        cacheWrite: 0,
        cost: (600 * 2 + 200 * 10 + 400 * 0.2) / 1_000_000,
      },
    });
    const [got] = fake.asked;
    expect(got).toMatchObject({
      api,
      model: "wide-1",
      system: "Be brief.",
      said: "hello",
      images: 1,
      tools: ["shell"],
    });
    expect(got?.headers["x-team"]).toBe("nyte");
    expect(got?.headers[api === "anthropic-messages" ? "x-api-key" : "authorization"]).toBe(
      api === "anthropic-messages" ? "sk-test" : "Bearer sk-test",
    );

    const second = await answer(
      api,
      targetModel,
      request({
        messages: [
          ...initial.messages,
          first.message,
          {
            role: "tool",
            call: "call_1",
            name: "shell",
            content: [{ type: "text", text: "a.txt" }],
            failed: false,
          },
        ],
      }),
    );
    expect(second.message.stop).toBe("stop");
    expect(second.message.content).toMatchObject([{ type: "text", text: "The tool said: a.txt" }]);
    expect(fake.asked[1]).toMatchObject({ last: "tool", said: "a.txt" });
  },
);

test.each(APIS)(
  "%s: bad JSON input, HTTP refusals, unreachable hosts, and aborts all end as messages",
  async (api) => {
    const refusals: readonly [Reply, object][] = [
      [
        { status: 401, error: "invalid x-api-key" },
        { class: "auth", status: 401 },
      ],
      [
        { status: 429, error: "slow down", headers: { "retry-after": "7" } },
        { class: "rate_limit", retryAfterMs: 7000 },
      ],
      [{ status: 429, error: "You exceeded your current quota" }, { class: "quota" }],
      [{ status: 529, error: "Overloaded" }, { class: "overloaded" }],
      [
        { status: 400, error: "prompt is too long: 250000 tokens > 200000 maximum" },
        { class: "context_window" },
      ],
      [
        { status: 500, error: "boom" },
        { class: "provider", status: 500 },
      ],
    ];
    const checked = api === "anthropic-messages" ? refusals : [];
    const replies: Reply[] = [
      { calls: [{ id: "call_1", name: "shell", input: '{"command": "ls' }], cutOff: true },
      ...checked.map(([reply]) => reply),
      { text: "One two three", hang: true },
    ];
    let next = 0;
    const fake = await serving(() => replies[next++] ?? { text: "ok" });
    const targetModel = model(api, fake.url);

    const badJson = await answer(api, targetModel, request());
    expect(badJson.message.content[0]).toMatchObject({
      type: "tool_call",
      id: "call_1",
      input: {},
      inputError: expect.stringContaining("wasn't a JSON object"),
    });

    for (const [reply, failure] of checked) {
      const { message } = await answer(api, targetModel, request());
      expect(message.failure).toMatchObject(failure);
      expect(message.failure?.message).toContain(reply.error);
    }

    if (api === "anthropic-messages") {
      const unreachable = await answer(api, model(api, "http://127.0.0.1:9"), request());
      expect(unreachable.message).toMatchObject({ failure: { class: "network" } });
    }

    const stopping = new AbortController();
    const aborted = await wiresByApi[api](
      targetModel,
      request(),
      KEYED,
      stopping.signal,
      (kind) => {
        if (kind === "text") stopping.abort();
      },
    );
    expect(aborted).toMatchObject({
      failure: { class: "aborted" },
      content: [{ type: "text" }],
    });
  },
);

test("thinking is asked for in each format's own way, and never when the level is off", async () => {
  const fake = await serving(() => ({ text: "ok" }));
  const ask = async (api: Api, changes: Partial<Model>, thinking: ModelRequest["thinking"]) => {
    await answer(api, model(api, fake.url, changes), request({ thinking }));
    return fake.asked.at(-1)?.body ?? {};
  };

  expect(
    await ask("anthropic-messages", { compat: { forceAdaptiveThinking: true } }, "xhigh"),
  ).toMatchObject({ thinking: { type: "adaptive" }, output_config: { effort: "xhigh" } });
  expect(await ask("anthropic-messages", {}, "medium")).toMatchObject({
    thinking: { type: "enabled", budget_tokens: 10_000 },
  });
  expect(await ask("anthropic-messages", {}, "off")).not.toHaveProperty("thinking");
  expect(await ask("openai-responses", {}, "minimal")).toMatchObject({
    reasoning: { effort: "low", summary: "auto" },
    include: ["reasoning.encrypted_content"],
    store: false,
  });
  expect(await ask("openai-responses", {}, undefined)).not.toHaveProperty("reasoning");
  expect(await ask("openai-completions", {}, "high")).toMatchObject({ reasoning_effort: "high" });
  expect(await ask("openai-completions", { reasoning: false }, "high")).not.toHaveProperty(
    "reasoning_effort",
  );
});

test("thinking goes back only to the model that wrote it", async () => {
  const fake = await serving(() => ({ thinking: "Hm.", text: "Yes." }));
  for (const api of ["anthropic-messages", "openai-responses"] as const) {
    const targetModel = model(api, fake.url);
    const first = await answer(api, targetModel, request({ thinking: "high" }));
    const again = request({
      thinking: "high",
      messages: [
        ...request().messages,
        first.message,
        { role: "user", content: [{ type: "text", text: "more" }] },
      ],
    });
    await answer(api, targetModel, again);
    expect(JSON.stringify(fake.asked.at(-1)?.body)).toContain(
      api === "anthropic-messages" ? '"signature":"sig-1"' : '"encrypted_content":"sealed-1"',
    );
    await answer(api, model(api, fake.url, { id: "narrow-1" }), again);
    const other = JSON.stringify(fake.asked.at(-1)?.body);
    expect(other).not.toContain("sig-1");
    expect(other).not.toContain("sealed-1");
    expect(other).toContain("Yes.");
  }
});

test("a Claude subscription's request says it is Claude Code's, with the token as a bearer", async () => {
  const fake = await serving(() => ({
    calls: [{ id: "toolu_1", name: "Read", input: { path: "a" } }],
  }));
  const { message } = await answer(
    "anthropic-messages",
    model("anthropic-messages", fake.url),
    request({ tools: [{ name: "read", description: "Read a file.", input: {} }] }),
    { via: "oauth", key: "sk-ant-oat-1", headers: {} },
  );
  const [got] = fake.asked;
  expect(got?.headers.authorization).toBe("Bearer sk-ant-oat-1");
  expect(got?.headers["x-api-key"]).toBeUndefined();
  expect(got?.headers["anthropic-beta"]).toContain("oauth-2025-04-20");
  expect(got?.headers["user-agent"]).toMatch(/^claude-cli\//u);
  expect(dig(got?.body, "system", 0, "text")).toBe(
    "You are Claude Code, Anthropic's official CLI for Claude.",
  );
  expect(dig(got?.body, "system", 1, "text")).toBe("Be brief.");
  expect(got?.tools).toEqual(["Read"]);
  expect(dig(got?.body, "tools", 0, "eager_input_streaming")).toBe(true);
  expect(got?.headers["anthropic-beta"]).not.toContain("fine-grained-tool-streaming");
  expect(message.content[0]).toMatchObject({ type: "tool_call", name: "read" });
});

test("an Anthropic error result carries only text, since the API refuses images in one", async () => {
  const fake = await serving(() => ({ text: "ok" }));
  await answer(
    "anthropic-messages",
    model("anthropic-messages", fake.url),
    request({
      messages: [
        ...request().messages,
        {
          role: "assistant",
          content: [{ type: "tool_call", id: "call_1", name: "shell", input: {} }],
          api: "anthropic-messages",
          provider: "acme",
          model: "wide-1",
          stop: "stop",
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
        },
        {
          role: "tool",
          call: "call_1",
          name: "shell",
          content: [
            { type: "text", text: "boom" },
            { type: "image", mime: "image/png", base64: "aGk=" },
          ],
          failed: true,
        },
      ],
    }),
  );
  const result = dig(fake.asked[0]?.body, "messages", 2, "content", 0);
  expect(dig(result, "is_error")).toBe(true);
  expect(dig(result, "content")).toEqual([
    { type: "text", text: "boom" },
    { type: "text", text: "(image left out of the error)" },
  ]);
});

test("a ChatGPT subscription's request names the account, and fast and Daybreak are asked for by name", async () => {
  const fake = await serving(() => ({ text: "ok" }));
  await answer(
    "openai-responses",
    model("openai-responses", fake.url, { baseUrl: `${fake.url}/backend-api/codex` }),
    request({ system: "", modes: ["fast", "daybreak"], session: "chat_9" }),
    { via: "oauth", key: "token-1", account: "acct_1", headers: {} },
  );
  const [got] = fake.asked;
  expect(got?.path).toBe("/backend-api/codex/responses");
  expect(got?.headers).toMatchObject({
    authorization: "Bearer token-1",
    "chatgpt-account-id": "acct_1",
    originator: "nyte",
    "session-id": "chat_9",
    "x-client-request-id": "chat_9",
  });
  expect(got?.body).toMatchObject({
    text: { verbosity: "low" },
    service_tier: "priority",
    access_programs: { cyber: "daybreak_blue" },
    prompt_cache_key: "chat_9",
  });
  expect(got?.body).not.toHaveProperty("max_output_tokens");
  expect(got?.body).not.toHaveProperty("instructions");
});

test("a Responses request opens its input with the system prompt, so the cached prefix holds across turns", async () => {
  const fake = await serving(() => ({ text: "ok" }));
  await answer("openai-responses", model("openai-responses", fake.url), request());
  await answer(
    "openai-responses",
    model("openai-responses", fake.url, { reasoning: false }),
    request(),
  );
  const [reasoning, plain] = fake.asked;
  expect(reasoning?.body).not.toHaveProperty("instructions");
  expect(dig(reasoning?.body, "input", 0)).toEqual({ role: "developer", content: "Be brief." });
  expect(dig(plain?.body, "input", 0)).toEqual({ role: "system", content: "Be brief." });
});

test("an OpenRouter Responses request names its session the way OpenRouter reads it", async () => {
  const fake = await serving(() => ({ text: "ok" }));
  await answer(
    "openai-responses",
    model("openai-responses", fake.url, { provider: "openrouter" }),
    request({ session: "chat_3" }),
  );
  const [got] = fake.asked;
  expect(got?.headers["x-session-id"]).toBe("chat_3");
  expect(got?.headers["session-id"]).toBeUndefined();
});

test("an Anthropic address is taken with or without its /v1", async () => {
  const fake = await serving(() => ({ text: "ok" }));
  await answer(
    "anthropic-messages",
    model("anthropic-messages", fake.url, { baseUrl: `${fake.url}/v1/` }),
    request(),
  );
  await answer(
    "anthropic-messages",
    model("anthropic-messages", fake.url, { baseUrl: `${fake.url}/proxy` }),
    request(),
  );
  expect(fake.asked.map((asked) => asked.path)).toEqual(["/v1/messages", "/proxy/v1/messages"]);
});
