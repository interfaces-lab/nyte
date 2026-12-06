import { describe, expect, it } from "vitest";
import type { ModelsConfig } from "../src/catalog/config.ts";
import { createModels } from "../src/models.ts";
import { InMemoryModelsStore } from "../src/models-store.ts";
import { generateCatalog } from "../worker/generate.ts";
import { envContext } from "./models-fixture.ts";

const CATALOG = "https://catalog.test/v1/catalog.json";
const ACME = "https://acme.test/v1";
const CHATGPT = "https://chatgpt.com/backend-api/codex";

function chatModel(id: string, name: string, address = ACME) {
  return {
    id,
    name,
    type: "chat",
    family: "acme-chat",
    modalities: { input: ["text"], output: ["text"] },
    capabilities: { reasoning: { supported: true, effort: ["low", "medium", "high"] } },
    limit: { context: 200_000, output: 32_000 },
    cost: { text: { input: { price: 1, cache: { read: 0.1 } }, output: { price: 4 } } },
    api: { responses: { base_url: address } },
  };
}

const MODELS_DEV = {
  acme: {
    id: "acme",
    name: "Acme",
    env: ["ACME_API_KEY"],
    models: { "acme-chat-1": chatModel("acme-chat-1", "Acme Chat 1") },
  },
  "openai-codex": {
    id: "openai-codex",
    name: "OpenAI Codex (ChatGPT plan)",
    env: [],
    models: {
      "gpt-6-sol": {
        ...chatModel("gpt-6-sol", "GPT-6 Sol", CHATGPT),
        canonical_id: "openai/gpt-6-sol",
      },
    },
  },
};

const REGISTRY = {
  version: "1.0.0",
  agents: [
    {
      id: "acme",
      name: "Acme Agent",
      version: "1.0.0",
      distribution: { npx: { package: "acme-agent@1.0.0", args: ["--acp"] } },
    },
  ],
};

function publish(config: ModelsConfig = { providers: {} }): string {
  const generated = generateCatalog({
    modelsDev: MODELS_DEV,
    registry: REGISTRY,
    config,
    now: new Date("2026-12-05"),
  });

  return JSON.stringify(generated.catalog);
}

const SSE = [
  {
    type: "response.output_item.done",
    sequence_number: 0,
    output_index: 0,
    item: {
      type: "message",
      id: "msg_1",
      role: "assistant",
      status: "completed",
      content: [{ type: "output_text", text: "hello", annotations: [] }],
    },
  },
  { type: "response.completed", sequence_number: 1, response: { id: "r", status: "completed" } },
]
  .map((event) => `data: ${JSON.stringify(event)}\n\n`)
  .join("");

function hashEtag(body: string): string {
  let sum = 7;

  for (let index = 0; index < body.length; index++) {
    sum = (sum * 31 + body.charCodeAt(index)) % 2_147_483_647;
  }

  return `"${String(sum)}"`;
}

function fakeWorkerAndProviders(initial: string) {
  const sentModels: unknown[] = [];
  const state = { catalog: initial, sentModels };
  const requests: { url: string; status: number; bytes: number; auth: string | null }[] = [];

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    let response = new Response("not found", { status: 404 });

    if (url.href === CATALOG) {
      const etag = hashEtag(state.catalog);

      response =
        request.headers.get("If-None-Match") === etag
          ? new Response(null, { status: 304 })
          : new Response(state.catalog, { headers: { ETag: etag } });
    } else if (url.pathname.endsWith("/responses")) {
      const sent: unknown = await request.clone().json();
      state.sentModels.push(
        typeof sent === "object" && sent !== null && "model" in sent ? sent.model : undefined,
      );
      response = new Response(SSE, { headers: { "content-type": "text/event-stream" } });
    }

    const bytes = response.body === null ? 0 : (await response.clone().arrayBuffer()).byteLength;
    requests.push({
      url: url.href,
      status: response.status,
      bytes,
      auth: request.headers.get("Authorization"),
    });

    return response;
  };

  return { fetch, requests, state };
}

function catalogModels(
  network: ReturnType<typeof fakeWorkerAndProviders>,
  options: { env?: Record<string, string>; store?: InMemoryModelsStore } = {},
) {
  return createModels({
    fetch: network.fetch,
    catalogUrl: CATALOG,
    modelsStore: options.store ?? new InMemoryModelsStore(),
    authContext: envContext(options.env ?? { ACME_API_KEY: "acme-key" }),
    builtinProviders: false,
  });
}

describe("the catalog", () => {
  it("serves a models.dev provider with no code of its own", async () => {
    const network = fakeWorkerAndProviders(publish());
    const models = catalogModels(network);

    expect((await models.refresh()).error).toBeUndefined();
    expect(models.getProvider("acme")).toMatchObject({
      api: "openai-responses",
      signIn: [{ method: "api_key", env: ["ACME_API_KEY"] }],
    });

    const model = models.getModel("acme", "acme-chat-1");

    if (model === undefined) throw new Error("Acme serves acme-chat-1");
    expect(model).toMatchObject({ baseUrl: ACME, contextWindow: 200_000, cost: { input: 1 } });

    const answer = await models.completeSimple(model, {
      messages: [{ role: "user", content: "hi", timestamp: 0 }],
    });

    expect(answer.errorMessage).toBeUndefined();
    expect(network.requests.find((request) => request.url === `${ACME}/responses`)?.auth).toBe(
      "Bearer acme-key",
    );
  });

  it("lists the ACP registry's agents as rows", async () => {
    const models = catalogModels(fakeWorkerAndProviders(publish()));
    await models.refresh();

    expect(models.getProvider("acme-acp")).toEqual({
      id: "acme-acp",
      name: "Acme Agent",
      signIn: [],
      agent: {
        version: "1.0.0",
        distribution: { npx: { package: "acme-agent@1.0.0", args: ["--acp"] } },
      },
    });
  });

  it("keeps the last good copy when a published file fails the shape check", async () => {
    const network = fakeWorkerAndProviders(publish());
    const store = new InMemoryModelsStore();
    const models = catalogModels(network, { store });
    await models.refresh();

    const changed = publish({
      providers: { acme: { modelOverrides: { "acme-chat-1": { name: "Renamed" } } } },
    });
    network.state.catalog = changed.replace('"contextWindow"', '"contextWindows"');
    const result = await models.refresh();

    expect(result.error?.message).toContain("unexpected shape");
    expect(models.getModel("acme", "acme-chat-1")?.name).toBe("Acme Chat 1");

    const restarted = catalogModels(network, { store });
    await restarted.refresh({ allowNetwork: false });
    expect(restarted.getModel("acme", "acme-chat-1")?.name).toBe("Acme Chat 1");
  });

  it("downloads nothing when the catalog is unchanged", async () => {
    const network = fakeWorkerAndProviders(publish());
    const models = catalogModels(network);
    await models.refresh();
    network.requests.length = 0;

    await models.refresh();

    expect(network.requests).toEqual([{ url: CATALOG, status: 304, bytes: 0, auth: null }]);
  });

  it("applies Nyte's models.json and the owner's on top", async () => {
    const network = fakeWorkerAndProviders(
      publish({
        providers: {
          acme: {
            modelOverrides: { "acme-chat-1": { contextWindow: 300_000 } },
            models: [{ id: "acme-chat-3", name: "Acme Chat 3", reasoning: true }],
          },
        },
      }),
    );
    const models = catalogModels(network);

    expect((await models.refresh()).error).toBeUndefined();
    expect(
      models.getModels("acme").map((model) => [model.id, model.name, model.contextWindow]),
    ).toEqual([
      ["acme-chat-1", "Acme Chat 1", 300_000],
      ["acme-chat-3", "Acme Chat 3", 128_000],
    ]);

    models.setModelsConfig({
      providers: {
        acme: { modelOverrides: { "acme-chat-3": { name: "Acme Three" } } },
        "my-server": {
          name: "My server",
          api: "openai-responses",
          baseUrl: "https://my-server.test/v1",
          apiKey: "${MY_SERVER_KEY}-local",
          models: [{ id: "my-model", contextWindow: 64_000 }],
        },
      },
    });

    expect(models.getModel("acme", "acme-chat-3")?.name).toBe("Acme Three");
    expect(models.getProvider("my-server")?.name).toBe("My server");

    const acme = models.getModel("acme", "acme-chat-1");
    const added = models.getModel("my-server", "my-model");

    if (acme === undefined || added === undefined) throw new Error("Both models are listed");
    await models.completeSimple(acme, {
      messages: [{ role: "user", content: "hi", timestamp: 0 }],
    });
    await models.completeSimple(added, {
      messages: [{ role: "user", content: "hi", timestamp: 0 }],
    });

    expect(network.state.sentModels).toEqual(["acme-chat-1", "my-model"]);
    expect(
      network.requests.find((request) => request.url.startsWith("https://my-server"))?.auth,
    ).toBe("Bearer -local");
  });

  it("runs commands and reads variables from the owner's models.json", async () => {
    const seen: Record<string, string | null> = {};
    const network = fakeWorkerAndProviders(
      publish({ providers: { acme: { headers: { "X-Plan": "plain" } } } }),
    );
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);

      if (request.url.endsWith("/responses")) {
        seen[new URL(request.url).host] =
          request.headers.get("X-Plan") ?? request.headers.get("X-Owner");
      }

      return network.fetch(input, init);
    };
    const models = createModels({
      fetch,
      catalogUrl: CATALOG,
      authContext: {
        ...envContext({ ACME_API_KEY: "acme-key" }),
        run: async () => "from-command\n",
      },
      builtinProviders: false,
    });
    await models.refresh();
    models.setModelsConfig({
      providers: {
        "my-server": {
          api: "openai-responses",
          baseUrl: "https://my-server.test/v1",
          apiKey: "!secret-tool lookup",
          headers: { "X-Owner": "$ACME_API_KEY" },
          models: [{ id: "my-model" }],
        },
      },
    });
    const context = { messages: [{ role: "user" as const, content: "hi", timestamp: 0 }] };

    for (const [provider, id] of [
      ["acme", "acme-chat-1"],
      ["my-server", "my-model"],
    ] as const) {
      const model = models.getModel(provider, id);

      if (model === undefined) throw new Error(`${provider} lists ${id}`);
      await models.completeSimple(model, context);
    }

    expect(seen).toEqual({ "acme.test": "plain", "my-server.test": "acme-key" });
    expect(
      network.requests.find((request) => request.url.startsWith("https://my-server"))?.auth,
    ).toBe("Bearer from-command");
  });
});
