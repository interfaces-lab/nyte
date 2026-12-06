import { Type } from "typebox";
import { Value } from "typebox/value";
import shipped from "../models.json" with { type: "json" };
import { readModelsConfig, unpublishable } from "../src/catalog/config.ts";
import type { ModelsConfig } from "../src/catalog/config.ts";
import { ACP_REGISTRY_URL, generateCatalog, MODELS_DEV_API_URL } from "./generate.ts";

/** The part of a Durable Object's storage this object uses. */
export interface CatalogStorage {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
}

export interface CatalogState {
  readonly storage: CatalogStorage;
}

const StoredSchema = Type.Object({ body: Type.String(), etag: Type.String() });

async function hashEtag(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));

  const hex = [...new Uint8Array(bytes, 0, 8)].map((byte) => byte.toString(16).padStart(2, "0"));

  return `"${hex.join("")}"`;
}

async function download(url: string): Promise<unknown> {
  const response = await fetch(url, { headers: { Accept: "application/json" } });

  if (!response.ok) throw new Error(`${url} answered HTTP ${String(response.status)}`);

  return response.json();
}

/**
 * One Durable Object holds Nyte's catalog: Nyte's `models.json`, and
 * `catalog.json` generated from it, models.dev and the ACP registry. It
 * regenerates on `POST /generate` and when the config is replaced, and serves
 * `catalog.json` with an ETag so an unchanged catalog costs a client nothing.
 */
export class CatalogObject {
  private readonly storage: CatalogStorage;

  constructor(state: CatalogState) {
    this.storage = state.storage;
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;

    if (request.method === "POST" && path === "/generate") return this.generate();

    if (request.method === "PUT" && path === "/v1/models.json") return this.replaceConfig(request);

    if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });

    if (path === "/v1/models.json") {
      return Response.json(await this.config(), { headers: { "Cache-Control": "no-store" } });
    }

    const stored = await this.storage.get("catalog");

    if (path !== "/v1/catalog.json" || !Value.Check(StoredSchema, stored)) {
      return new Response("Not found", { status: 404 });
    }

    const headers = { ETag: stored.etag, "Cache-Control": "public, max-age=300" };

    if (request.headers.get("If-None-Match")?.replace(/^W\//u, "") === stored.etag) {
      return new Response(null, { status: 304, headers });
    }

    return new Response(stored.body, {
      headers: { ...headers, "Content-Type": "application/json" },
    });
  }

  private async config(): Promise<ModelsConfig> {
    return (
      readModelsConfig(await this.storage.get("config")) ??
      readModelsConfig(shipped) ?? { providers: {} }
    );
  }

  private async replaceConfig(request: Request): Promise<Response> {
    const config = readModelsConfig(await request.json().catch(() => undefined));
    const refusal = config === undefined ? "it is not a models.json config" : unpublishable(config);

    if (config === undefined || refusal !== undefined) {
      return new Response(`Refused: ${refusal ?? ""}`, { status: 400 });
    }

    await this.storage.put("config", config);

    return this.generate();
  }

  private async generate(): Promise<Response> {
    const [modelsDev, registry] = await Promise.all([
      download(MODELS_DEV_API_URL),
      download(ACP_REGISTRY_URL),
    ]);
    const { catalog, problems } = generateCatalog({
      modelsDev,
      registry,
      config: await this.config(),
      now: new Date(),
    });
    const body = JSON.stringify(catalog);
    const etag = await hashEtag(body);
    const stored = await this.storage.get("catalog");
    const changed = !Value.Check(StoredSchema, stored) || stored.etag !== etag;

    if (changed) await this.storage.put("catalog", { body, etag });

    return Response.json({ changed, problems });
  }
}
