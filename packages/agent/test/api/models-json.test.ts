import { expect, test } from "vitest";
import type { ApiProvider } from "../../src/api/catalog.ts";
import { applyModelsJson } from "../../src/api/models-json.ts";
import type { Model } from "../../src/api/types.ts";

function model(provider: string, id: string, changes: Partial<Model> = {}): Model {
  return {
    id,
    name: id,
    provider,
    api: "anthropic-messages",
    baseUrl: "https://api.anthropic.com/v1",
    reasoning: true,
    images: true,
    cost: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
    contextWindow: 200_000,
    maxTokens: 64_000,
    ...changes,
  };
}

const CATALOG: ApiProvider[] = [
  {
    id: "anthropic",
    name: "Anthropic",
    api: "anthropic-messages",
    signIn: [
      { method: "oauth", flow: "anthropic" },
      { method: "api_key", env: ["ANTHROPIC_API_KEY"] },
    ],
    models: [model("anthropic", "claude-a"), model("anthropic", "claude-b")],
  },
  {
    id: "opencode",
    name: "OpenCode",
    api: "openai-responses",
    signIn: [{ method: "api_key", env: ["OPENCODE_API_KEY"] }],
    models: [
      model("opencode", "gpt-x", {
        api: "openai-responses",
        baseUrl: "https://opencode.ai/inference/openai/v1",
      }),
    ],
  },
];

const AGENTS = new Map([
  ["claude-code", "the Claude Code harness"],
  ["antigravity", "the Antigravity agent"],
]);

function apply(config: unknown) {
  return applyModelsJson(CATALOG, JSON.stringify(config), AGENTS);
}

test("without a file the catalog's providers are the list", () => {
  expect(applyModelsJson(CATALOG, undefined, AGENTS)).toEqual({ providers: CATALOG, problems: [] });
});

test("a custom provider with a catalog provider's ID replaces it, and each value it sets reaches every model", () => {
  const { providers, problems } = apply({
    providers: {
      anthropic: {
        name: "Anthropic through a proxy",
        baseUrl: "https://proxy.example/v1",
        apiKey: "$PROXY_KEY",
        headers: { "x-team": "nyte" },
        compat: { supportsLongCacheRetention: false },
      },
    },
  });
  const anthropic = providers.find((provider) => provider.id === "anthropic");

  expect(problems).toEqual([]);
  expect(providers.map((provider) => provider.id)).toEqual(["anthropic", "opencode"]);
  expect(anthropic).toMatchObject({ name: "Anthropic through a proxy", key: "$PROXY_KEY" });
  expect(anthropic?.signIn).toEqual(CATALOG[0]?.signIn);
  expect(
    anthropic?.models.map(({ id, baseUrl, headers, compat }) => ({ id, baseUrl, headers, compat })),
  ).toEqual([
    {
      id: "claude-a",
      baseUrl: "https://proxy.example/v1",
      headers: { "x-team": "nyte" },
      compat: { supportsLongCacheRetention: false },
    },
    {
      id: "claude-b",
      baseUrl: "https://proxy.example/v1",
      headers: { "x-team": "nyte" },
      compat: { supportsLongCacheRetention: false },
    },
  ]);
});

test("of two models with one ID the file's is used, and no ID is listed twice", () => {
  const { providers, problems } = apply({
    providers: {
      anthropic: {
        models: [
          { id: "claude-b", name: "Claude B, mine", contextWindow: 1000 },
          { id: "claude-c" },
          { id: "claude-c", name: "Claude C, again" },
        ],
        modelOverrides: { "claude-a": { name: "Claude A, renamed", cost: { input: 1 } }, gone: {} },
      },
    },
  });
  const models = providers.find((provider) => provider.id === "anthropic")?.models ?? [];

  expect(problems).toEqual([]);
  expect(models.map(({ id, name }) => ({ id, name }))).toEqual([
    { id: "claude-a", name: "Claude A, renamed" },
    { id: "claude-b", name: "Claude B, mine" },
    { id: "claude-c", name: "Claude C, again" },
  ]);
  expect(models[0]?.cost).toEqual({ input: 1, output: 15, cacheRead: 0.3, cacheWrite: 3.75 });
  expect(models[1]).toMatchObject({
    contextWindow: 1000,
    baseUrl: "https://api.anthropic.com/v1",
    api: "anthropic-messages",
  });
});

test("a custom provider that changes the wire format must bring its own models, or it is refused", () => {
  const refused = apply({
    providers: { anthropic: { api: "openai-completions", baseUrl: "http://localhost:4000/v1" } },
  });

  expect(refused.providers.map((provider) => provider.id)).toEqual(["opencode"]);
  expect(refused.problems).toEqual([
    {
      provider: "anthropic",
      message: expect.stringContaining('List its models under "models"'),
    },
  ]);

  const own = apply({
    providers: {
      anthropic: {
        api: "openai-completions",
        baseUrl: "http://localhost:4000/v1",
        models: [{ id: "local-claude" }],
      },
    },
  });
  const anthropic = own.providers.find((provider) => provider.id === "anthropic");

  expect(own.problems).toEqual([]);
  expect(anthropic?.api).toBe("openai-completions");
  expect(anthropic?.models.map(({ id, api, baseUrl }) => ({ id, api, baseUrl }))).toEqual([
    { id: "local-claude", api: "openai-completions", baseUrl: "http://localhost:4000/v1" },
  ]);
});

test("a custom provider with an agent's ID is refused before its models are read", () => {
  const { providers, problems } = apply({
    providers: {
      "claude-code": {
        baseUrl: "http://localhost:1/v1",
        api: "openai-completions",
        models: "not even a list",
      },
      antigravity: 7,
      ollama: {
        baseUrl: "http://localhost:11434/v1",
        api: "openai-completions",
        apiKey: "ollama",
        models: [{ id: "qwen" }],
      },
    },
  });

  expect(providers.map((provider) => provider.id)).toEqual(["anthropic", "opencode", "ollama"]);
  expect(problems.map((problem) => problem.provider)).toEqual(["claude-code", "antigravity"]);
  expect(problems[0]?.message).toContain("the ID of the Claude Code harness");
  expect(problems[1]?.message).toContain("the ID of the Antigravity agent");
});

test("a model is listed only when the engine has a wire format and an address for it", () => {
  const { providers, problems } = apply({
    providers: {
      mixed: {
        baseUrl: "http://localhost:9/v1",
        models: [
          { id: "spoken", api: "openai-completions" },
          { id: "gemini", api: "google-generative-ai" },
          { id: "formatless" },
          { name: "nameless" },
        ],
      },
      nowhere: { api: "openai-responses", models: [{ id: "lost" }] },
      alien: { api: "bedrock-converse-stream", baseUrl: "http://x", models: [{ id: "m" }] },
      empty: { api: "openai-responses", baseUrl: "http://x" },
    },
  });

  expect(
    providers.find((provider) => provider.id === "mixed")?.models.map((each) => each.id),
  ).toEqual(["spoken"]);
  expect(providers.map((provider) => provider.id)).toEqual(["anthropic", "opencode", "mixed"]);
  expect(
    problems.map(
      ({ provider, message }) => `${provider}: ${message.split(": ").slice(1).join(": ")}`,
    ),
  ).toEqual([
    expect.stringMatching(
      /^mixed: the model "gemini" of "mixed" uses the wire format "google-generative-ai"/u,
    ),
    expect.stringMatching(/^mixed: the model "formatless" of "mixed" has no wire format/u),
    expect.stringMatching(/^mixed: a model of "mixed" has no "id"/u),
    expect.stringMatching(/^nowhere: the model "lost" of "nowhere" has no address/u),
    expect.stringMatching(/^nowhere: the provider "nowhere" has no model Nyte can call/u),
    expect.stringMatching(
      /^alien: the provider "alien" uses the wire format "bedrock-converse-stream"/u,
    ),
    expect.stringMatching(
      /^empty: the provider "empty" is not in the catalog and lists no models/u,
    ),
  ]);
});

test("a file that isn't JSON loads no custom provider and says so, and no problem ever holds a key", () => {
  const broken = applyModelsJson(
    CATALOG,
    '{ "providers": { "x": { "apiKey": "sk-secret-1" ',
    AGENTS,
  );

  expect(broken.providers).toEqual(CATALOG);
  expect(broken.problems).toHaveLength(1);
  expect(broken.problems[0]?.message).toMatch(/isn't valid JSON \(line 1 column \d+\)/u);

  const refused = apply({
    providers: {
      antigravity: { apiKey: "sk-secret-2", models: [] },
      alien: { api: "nope", apiKey: "sk-secret-3" },
    },
  });

  expect(JSON.stringify([broken.problems, refused.problems])).not.toContain("sk-secret");
});
