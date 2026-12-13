import { afterEach, expect, test } from "vitest";
import type {
  Api,
  AssistantMessage,
  Auth,
  Model,
  Request,
  StreamEvent,
} from "../../src/api/types.ts";
import { wires } from "../../src/api/wire/index.ts";
import { dig, fakeProvider } from "./fake-provider.ts";
import type { Asked, FakeProvider, Reply } from "./fake-provider.ts";

const APIS: readonly Api[] = ["anthropic-messages", "openai-responses", "openai-completions"];

const speaks = wires(fetch, { bearer: () => false });

let provider: FakeProvider | undefined;

afterEach(async () => {
  await provider?.close();
  provider = undefined;
});

async function serving(answer: (asked: Asked) => Reply): Promise<FakeProvider> {
  provider = await fakeProvider(answer);

  return provider;
}

function model(api: Api, url: string, changes: Partial<Model> = {}): Model {
  return {
    id: "wide-1",
    name: "Wide",
    provider: "acme",
    api,
    baseUrl: `${url}/v1`,
    reasoning: true,
    thinkingLevels: { off: null, minimal: null, xhigh: "xhigh" },
    images: true,
    cost: { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
    contextWindow: 200_000,
    maxTokens: 32_000,
    ...changes,
  };
}

const KEYED: Auth = { via: "api_key", key: "sk-test", headers: { "x-team": "nyte" } };

const TOOLS = [
  {
    name: "shell",
    description: "Run a command.",
    input: { properties: { command: { type: "string" } } },
  },
];

function request(changes: Partial<Request> = {}): Request {
  return {
    system: "Be brief.",
    messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }],
    tools: TOOLS,
    ...changes,
  };
}

async function answer(
  api: Api,
  held: Model,
  asked: Request,
  auth: Auth = KEYED,
  signal = new AbortController().signal,
): Promise<{ readonly events: StreamEvent[]; readonly message: AssistantMessage }> {
  const events: StreamEvent[] = [];

  for await (const event of speaks[api].stream(held, asked, auth, signal)) events.push(event);
  const done = events.at(-1);

  if (done?.type !== "done") throw new Error("The stream ended without a message.");

  return { events, message: done.message };
}

test.each(APIS)(
  "%s: text and thinking stream as they come, and the message holds them with what they cost",
  async (api) => {
    const fake = await serving(() => ({
      thinking: "Let me think.",
      text: "Hello there, friend.",
      usage: { input: 1000, output: 200, cached: 400 },
    }));
    const { events, message } = await answer(
      api,
      model(api, fake.url),
      request({ thinking: "high", session: "chat_1" }),
    );

    expect(
      events
        .filter((event) => event.type === "thinking")
        .map((event) => event.text)
        .join(""),
    ).toBe("Let me think.");
    expect(
      events
        .filter((event) => event.type === "text")
        .map((event) => event.text)
        .join(""),
    ).toBe("Hello there, friend.");
    expect(message).toMatchObject({ stop: "stop", provider: "acme", api, model: "wide-1" });
    expect(message.failure).toBeUndefined();
    expect(message.content.map((part) => [part.type, "text" in part ? part.text : ""])).toEqual([
      ["thinking", "Let me think."],
      ["text", "Hello there, friend."],
    ]);
    expect(message.usage).toEqual({
      input: 600,
      output: 200,
      cacheRead: 400,
      cacheWrite: 0,
      cost: (600 * 2 + 200 * 10 + 400 * 0.2) / 1_000_000,
    });

    const [got] = fake.asked;

    expect(got).toMatchObject({
      api,
      model: "wide-1",
      system: "Be brief.",
      said: "hello",
      tools: ["shell"],
    });
    expect(got?.headers["x-team"]).toBe("nyte");
    expect(got?.headers[api === "anthropic-messages" ? "x-api-key" : "authorization"]).toBe(
      api === "anthropic-messages" ? "sk-test" : "Bearer sk-test",
    );
  },
);

test.each(APIS)(
  "%s: a tool call comes back whole, and its result is replayed to the model",
  async (api) => {
    const fake = await serving((asked) =>
      asked.last === "tool"
        ? { text: `The tool said: ${asked.said}` }
        : {
            text: "Running it.",
            calls: [{ id: "call_1", name: "shell", input: { command: "ls -a" } }],
          },
    );
    const held = model(api, fake.url);
    const first = await answer(api, held, request());

    expect(first.message.stop).toBe("tool_use");
    expect(first.message.content.at(-1)).toMatchObject({
      type: "tool_call",
      id: "call_1",
      name: "shell",
      input: { command: "ls -a" },
    });

    const second = await answer(
      api,
      held,
      request({
        messages: [
          ...request().messages,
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

    expect(second.message.content).toMatchObject([{ type: "text", text: "The tool said: a.txt" }]);
    expect(fake.asked[1]).toMatchObject({ last: "tool", said: "a.txt" });
  },
);

test.each(APIS)("%s: an image the user sent reaches the model as an image", async (api) => {
  const fake = await serving(() => ({ text: "A picture." }));

  await answer(
    api,
    model(api, fake.url),
    request({
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "look" },
            { type: "image", mime: "image/png", base64: "aGk=" },
          ],
        },
      ],
    }),
  );

  expect(fake.asked[0]).toMatchObject({ said: "look", images: 1 });
});

test.each(APIS)(
  "%s: input that isn't JSON is kept as a call the loop refuses, and a cut-off response says so",
  async (api) => {
    const fake = await serving(() => ({
      calls: [{ id: "call_1", name: "shell", input: '{"command": "ls' }],
      cutOff: true,
    }));
    const { message } = await answer(api, model(api, fake.url), request());

    expect(message.content[0]).toMatchObject({ type: "tool_call", id: "call_1", input: {} });
    expect(message.content[0]).toHaveProperty(
      "inputError",
      expect.stringContaining("wasn't a JSON object"),
    );
  },
);

test.each(APIS)(
  "%s: a refusal ends the stream with what the provider said and what kind of failure it is",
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
        { class: "context_window", overflow: true },
      ],
      [
        { status: 500, error: "boom" },
        { class: "provider", status: 500 },
      ],
    ];
    let next = 0;
    const fake = await serving(() => refusals[next++]?.[0] ?? { text: "ok" });

    for (const [reply, failure] of refusals) {
      const { message } = await answer(api, model(api, fake.url), request());

      expect(message.stop).toBe("error");
      expect(message.failure).toMatchObject(failure);
      expect(message.failure?.message).toContain(reply.error);
    }
  },
);

test.each(APIS)(
  "%s: a provider that can't be reached, and a request stopped mid-answer, both end as a message",
  async (api) => {
    const unreachable = await answer(api, model(api, "http://127.0.0.1:9"), request());

    expect(unreachable.message).toMatchObject({ stop: "error", failure: { class: "network" } });

    const fake = await serving(() => ({ text: "One two three", hang: true }));
    const stopping = new AbortController();
    const events: StreamEvent[] = [];

    for await (const event of speaks[api].stream(
      model(api, fake.url),
      request(),
      KEYED,
      stopping.signal,
    )) {
      events.push(event);
      if (event.type === "text") stopping.abort();
    }

    expect(events.at(-1)).toMatchObject({
      type: "done",
      message: { stop: "aborted", failure: { class: "aborted" }, content: [{ type: "text" }] },
    });
  },
);

test("thinking is asked for in each format's own way, and never when the level is off", async () => {
  const fake = await serving(() => ({ text: "ok" }));
  const ask = async (api: Api, changes: Partial<Model>, thinking: Request["thinking"]) => {
    await answer(api, model(api, fake.url, changes), request({ thinking }));

    return fake.asked.at(-1)?.body ?? {};
  };

  expect(
    await ask("anthropic-messages", { compat: { forceAdaptiveThinking: true } }, "xhigh"),
  ).toMatchObject({
    thinking: { type: "adaptive" },
    output_config: { effort: "xhigh" },
  });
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
    const held = model(api, fake.url);
    const first = await answer(api, held, request({ thinking: "high" }));
    const again = request({
      thinking: "high",
      messages: [
        ...request().messages,
        first.message,
        { role: "user", content: [{ type: "text", text: "more" }] },
      ],
    });

    await answer(api, held, again);
    const own = JSON.stringify(fake.asked.at(-1)?.body);

    expect(own).toContain(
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
  expect(message.content[0]).toMatchObject({ type: "tool_call", name: "read" });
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
    session_id: "chat_9",
  });
  expect(got?.body).toMatchObject({
    instructions: "You are a helpful assistant.",
    service_tier: "priority",
    access_programs: { cyber: "daybreak_blue" },
    prompt_cache_key: "chat_9",
  });
  expect(got?.body).not.toHaveProperty("max_output_tokens");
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
