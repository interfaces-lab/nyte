import { Type } from "typebox";
import { Value } from "typebox/value";
import shipped from "../models.json" with { type: "json" };
import { readCatalog, unpublishable } from "../src/catalog.ts";
import { generateCatalog, MODELS_DEV_API_URL } from "./generate.ts";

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

  private async config(): Promise<unknown> {
    return (await this.storage.get("config")) ?? shipped;
  }

  private async replaceConfig(request: Request): Promise<Response> {
    const config: unknown = await request.json().catch(() => undefined);
    const refusal =
      typeof config === "object" && config !== null
        ? unpublishable(config)
        : "it is not a models.json config";

    if (refusal !== undefined) return new Response(`Refused: ${refusal}`, { status: 400 });

    return this.generate(config);
  }

  private async generate(replacing?: unknown): Promise<Response> {
    const { catalog, problems, refused, unread } = generateCatalog({
      modelsDev: await download(MODELS_DEV_API_URL),
      config: replacing ?? (await this.config()),
      now: new Date(),
    });

    if (replacing !== undefined && refused.length > 0) {
      return new Response(`Refused: ${refused.join("\n")}`, { status: 400 });
    }

    const saved = await this.storage.get("catalog");
    const stored = Value.Check(StoredSchema, saved) ? saved : undefined;
    const published = stored === undefined ? [] : (readCatalog(JSON.parse(stored.body)) ?? []);
    const lost = published.filter((provider) => unread.includes(provider.id));

    if (lost.length > 0) {
      throw new Error(
        `The catalog would lose ${lost.map((provider) => provider.id).join(", ")}, so it stays as it is: ${problems.slice(0, 5).join("; ")}`,
      );
    }

    if (replacing !== undefined) await this.storage.put("config", replacing);
    const body = JSON.stringify(catalog);
    const etag = await hashEtag(body);
    const changed = stored?.etag !== etag;

    if (changed) await this.storage.put("catalog", { body, etag });

    return Response.json({ changed, problems: [...problems, ...refused] });
  }
}
