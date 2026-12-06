import { CatalogObject } from "./catalog-object.ts";

export { CatalogObject };

interface CatalogStub {
  fetch(request: Request): Promise<Response>;
}

/** What `wrangler.jsonc` binds. `ADMIN_TOKEN` is a secret: `wrangler secret put ADMIN_TOKEN`. */
export interface Env {
  readonly CATALOG: {
    idFromName(name: string): unknown;
    get(id: unknown): CatalogStub;
  };
  readonly ADMIN_TOKEN: string;
}

function catalog(env: Env): CatalogStub {
  return env.CATALOG.get(env.CATALOG.idFromName("catalog"));
}

async function authorized(request: Request, token: string): Promise<boolean> {
  const digest = async (text: string) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  const [left, right] = await Promise.all([
    digest(request.headers.get("Authorization") ?? ""),
    digest(`Bearer ${token}`),
  ]);

  return token !== "" && left.every((byte, index) => byte === right[index]);
}

/**
 * Nyte's catalog: `GET /v1/catalog.json` and `/v1/models.json` for everyone,
 * and `PUT /v1/models.json` with the admin token, which replaces Nyte's
 * config and regenerates at once. Otherwise the cron in `wrangler.jsonc`
 * regenerates twice a day.
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!new URL(request.url).pathname.startsWith("/v1/")) {
      return new Response("Not found", { status: 404 });
    }

    if (request.method === "PUT" && !(await authorized(request, env.ADMIN_TOKEN))) {
      return new Response("Unauthorized", { status: 401 });
    }

    return catalog(env).fetch(request);
  },

  async scheduled(_controller: unknown, env: Env): Promise<void> {
    const response = await catalog(env).fetch(
      new Request("https://catalog.internal/generate", { method: "POST" }),
    );

    if (!response.ok) throw new Error(`Catalog generation failed: ${await response.text()}`);
  },
};
