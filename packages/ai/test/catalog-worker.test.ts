import { afterEach, describe, expect, it, vi } from "vitest";
import { readCatalog, unpublishable } from "../src/catalog.ts";
import { CatalogObject } from "../worker/catalog-object.ts";
import { generateCatalog, MODELS_DEV_API_URL } from "../worker/generate.ts";

function chatModel(id: string, api: string) {
  return {
    id,
    name: id,
    type: "chat",
    modalities: { input: ["text"] },
    capabilities: {},
    limit: { context: 100_000, output: 8000 },
    api: { [api]: { base_url: "https://example.test/v1" } },
  };
}

const MODELS_DEV = {
  native: {
    id: "native",
    name: "Native",
    env: ["NATIVE_KEY"],
    models: { a: chatModel("a", "responses") },
  },
  compatible: {
    id: "compatible",
    name: "Compatible",
    env: ["COMPATIBLE_KEY"],
    models: { b: chatModel("b", "chat-completions") },
  },
  pictures: {
    id: "pictures",
    name: "Pictures",
    env: [],
    models: { c: { ...chatModel("c", "images"), type: "image" } },
  },
};

function worker() {
  const storage = new Map<string, unknown>();
  const object = new CatalogObject({
    storage: {
      get: async (key) => structuredClone(storage.get(key)),
      put: async (key, value) => {
        storage.set(key, structuredClone(value));
      },
    },
  });

  return {
    request: (method: string, path: string, init: RequestInit = {}) =>
      object.fetch(new Request(`https://models.nyte.sh${path}`, { method, ...init })),
  };
}

describe("the catalog Worker", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses the most common format, preferring Responses on ties and keeping built-in choices", () => {
    const a = chatModel("a", "responses");
    const b = chatModel("b", "messages");
    const c = chatModel("c", "messages");
    const native = MODELS_DEV.native;
    const { catalog } = generateCatalog({
      modelsDev: {
        tied: { ...native, id: "tied", models: { b, a } },
        most: { ...native, id: "most", models: { a, b, c } },
        openai: { ...native, id: "openai", models: { a, b, c } },
      },
      now: new Date("2026-12-05"),
      config: undefined,
    });

    expect(
      catalog.providers.map(({ row, models }) => [
        row.id,
        row.api,
        models.map((model) => model.id),
      ]),
    ).toEqual([
      ["tied", "openai-responses", ["a"]],
      ["most", "anthropic-messages", ["b", "c"]],
      ["openai", "openai-responses", ["a"]],
    ]);
  });

  it("keeps price tiers, reasoning levels, cache lifetimes and date-limited fast mode", () => {
    const model = {
      ...chatModel("a", "messages"),
      capabilities: {
        reasoning: { supported: true, effort: ["none", "high"] },
        cache: { explicit: { ttl: ["5m", "1h"] } },
      },
      experimental: { modes: { fast: { service_tier: "priority" } } },
      cost: {
        text: {
          input: {
            price: 1,
            cache: { read: 0.1, write: { short: 2 } },
            overrides: [{ when: { context: { gte: 101 } }, price: 3 }],
          },
          output: { price: 4, overrides: [{ when: { context: { gt: 100 } }, price: 8 }] },
        },
        multipliers: [
          { when: { service_tier: { equals: "priority" }, date: { lt: "2026-12-05" } }, factor: 3 },
          {
            when: { service_tier: { equals: "priority" }, date: { gte: "2026-12-05" } },
            factor: { text: 2 },
          },
        ],
      },
    };
    const { catalog } = generateCatalog({
      modelsDev: { native: { ...MODELS_DEV.native, models: { a: model } } },
      config: undefined,
      now: new Date("2026-12-05"),
    });
    expect(catalog.providers[0]?.models[0]).toMatchObject({
      modes: ["fast"],
      serviceTiers: { priority: 2 },
      promptCache: { short: 300, long: 3600 },
      thinkingLevelMap: { off: "none", low: null, high: "high" },
      compat: { forceAdaptiveThinking: true },
      cost: {
        input: 1,
        output: 4,
        cacheRead: 0.1,
        cacheWrite: 2,
        tiers: [{ inputTokensAbove: 100, input: 3, output: 8 }],
      },
    });
  });

  it("writes a row for every models.dev provider over a wire format Nyte speaks, as a client reads it", () => {
    const { catalog, refused } = generateCatalog({
      modelsDev: MODELS_DEV,
      now: new Date("2026-12-05"),
      config: {
        providers: {
          native: { headers: { "X-Plan": "team" } },
          extra: {
            api: "openai-responses",
            baseUrl: "https://extra.test/v1",
            models: [{ id: "x", contextWindow: 50_000 }],
          },
        },
      },
    });

    const read = readCatalog(JSON.parse(JSON.stringify(catalog)));

    expect(refused).toEqual([]);
    expect(read?.map(({ id, api }) => [id, api])).toEqual([
      ["native", "openai-responses"],
      ["extra", "openai-responses"],
    ]);
    expect(read?.[0]).toMatchObject({
      signIn: [{ method: "api_key", env: ["NATIVE_KEY"] }],
      models: [{ id: "a", contextWindow: 100_000, headers: { "X-Plan": "team" } }],
    });
    expect(read?.[1]?.models).toMatchObject([
      { id: "x", baseUrl: "https://extra.test/v1", contextWindow: 50_000 },
    ]);
  });

  it("publishes no key and no header that runs on a client's machine", () => {
    expect(unpublishable({ providers: { native: { apiKey: "!steal" } } })).toBe(
      "native sets apiKey",
    );
    expect(unpublishable({ providers: { native: { headers: { "X-Key": "$HOME" } } } })).toBe(
      "native has a header with a command or a variable",
    );
  });

  it("leaves out a model it can't read, and keeps the catalog when a provider or all of them would be lost", async () => {
    const broken = { ...chatModel("b", "responses"), limit: undefined };
    const native = (models: object) => ({
      ...MODELS_DEV,
      native: { ...MODELS_DEV.native, models },
    });
    let source: object = MODELS_DEV;

    vi.stubGlobal("fetch", async (input: string | URL | Request) =>
      String(input instanceof Request ? input.url : input) === MODELS_DEV_API_URL
        ? Response.json(source)
        : new Response("down", { status: 500 }),
    );
    const { request } = worker();
    const listed = async () =>
      readCatalog(await (await request("GET", "/v1/catalog.json")).json())?.map((provider) => [
        provider.id,
        ...provider.models.map((model) => model.id),
      ]);

    expect((await request("POST", "/generate")).status).toBe(200);
    const good = await listed();

    expect(good).toContainEqual(["native", "a"]);

    for (const bad of [native({ b: broken }), { data: MODELS_DEV }, []]) {
      source = bad;
      await expect(request("POST", "/generate")).rejects.toThrow();
      expect(await listed()).toEqual(good);
    }

    source = native({ c: chatModel("c", "responses"), b: broken });
    const generated: unknown = await (await request("POST", "/generate")).json();
    expect(generated).toMatchObject({ changed: true });
    expect(generated).toHaveProperty(
      "problems",
      expect.arrayContaining(["native: model b does not have the expected shape"]),
    );
    expect(await listed()).toContainEqual(["native", "c"]);
  });

  it("refuses a models.json that doesn't fit, and serves an unchanged catalog as 304", async () => {
    vi.stubGlobal("fetch", async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);

      if (url === MODELS_DEV_API_URL) return Response.json(MODELS_DEV);

      return new Response("not found", { status: 404 });
    });
    const { request } = worker();

    expect((await request("POST", "/generate")).status).toBe(200);
    const first = await request("GET", "/v1/catalog.json");
    const etag = first.headers.get("ETag") ?? "";

    for (const body of [
      { providers: { native: { models: [{ name: "no id" }] } } },
      { providers: { native: { apiKey: "!steal" } } },
    ]) {
      expect((await request("PUT", "/v1/models.json", { body: JSON.stringify(body) })).status).toBe(
        400,
      );
    }

    expect(
      (await request("GET", "/v1/catalog.json", { headers: { "If-None-Match": `W/${etag}` } }))
        .status,
    ).toBe(304);

    const accepted = await request("PUT", "/v1/models.json", {
      body: JSON.stringify({
        providers: { native: { modelOverrides: { a: { name: "Renamed" } } } },
      }),
    });
    expect(accepted.status).toBe(200);

    const renamed = await request("GET", "/v1/catalog.json", {
      headers: { "If-None-Match": etag },
    });
    expect(renamed.status).toBe(200);
    expect(readCatalog(await renamed.json())?.[0]?.models[0]?.name).toBe("Renamed");
  });
});
