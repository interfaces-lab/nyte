import { afterEach, describe, expect, it, vi } from "vitest";
import { readCatalog, unpublishable } from "../src/catalog.ts";
import { CatalogObject } from "../worker/catalog-object.ts";
import { ACP_REGISTRY_URL, generateCatalog, MODELS_DEV_API_URL } from "../worker/generate.ts";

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

const REGISTRY = { version: "1.0.0", agents: [] };

describe("the catalog Worker", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("writes a row for every models.dev provider over a wire format Nyte speaks, as a client reads it", () => {
    const { catalog, refused } = generateCatalog({
      modelsDev: MODELS_DEV,
      registry: REGISTRY,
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

  it("refuses a models.json that doesn't fit, and serves an unchanged catalog as 304", async () => {
    vi.stubGlobal("fetch", async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);

      if (url === MODELS_DEV_API_URL) return Response.json(MODELS_DEV);

      if (url === ACP_REGISTRY_URL) return Response.json(REGISTRY);

      return new Response("not found", { status: 404 });
    });
    const storage = new Map<string, unknown>();
    const object = new CatalogObject({
      storage: {
        get: async (key) => structuredClone(storage.get(key)),
        put: async (key, value) => {
          storage.set(key, structuredClone(value));
        },
      },
    });
    const request = (method: string, path: string, init: RequestInit = {}) =>
      object.fetch(new Request(`https://models.nyte.sh${path}`, { method, ...init }));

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
