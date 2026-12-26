import { createHash, randomUUIDv7 } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, Server as HttpServer, ServerResponse } from "node:http";
import { afterAll, beforeAll, expect, test } from "vitest";
import { extensionHost } from "@nyte-ai/sdk/server";
import type {
  ChatsMessage,
  ExtensionsMCPState,
  IdChat,
  ModelsStep,
  Server,
} from "@nyte-ai/sdk/server";
import { dial } from "@nyte-ai/sdk/server/node";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import { oauthStore } from "../src/extensions/mcp-oauth.ts";
import { followMcp, mcpControl } from "../src/extensions/mcp.ts";

const POLL = { timeout: 10_000 };

interface FakeOAuthMcp {
  readonly url: string;
  readonly registrations: Record<string, unknown>[];
  readonly grants: string[];
  readonly inits: () => number;
  readonly valid: Set<string>;
  failRefresh: boolean;
  onCall: (() => Promise<void>) | undefined;
  onRefresh: (() => Promise<void>) | undefined;
  close(): Promise<void>;
}

function record(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text);

  return typeof parsed === "object" && parsed !== null
    ? Object.fromEntries(Object.entries(parsed))
    : {};
}

async function body(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];

  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }

  return Buffer.concat(chunks).toString("utf8");
}

function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
}

async function startFakeOAuthMcp(): Promise<FakeOAuthMcp> {
  let base = "";
  let issued = 0;
  let inits = 0;
  const codes = new Map<string, { challenge: string; redirect: string; client: string }>();
  const refreshTokens = new Set<string>();

  const fake: FakeOAuthMcp = {
    url: "",
    registrations: [],
    grants: [],
    inits: () => inits,
    valid: new Set(),
    failRefresh: false,
    onCall: undefined,
    onRefresh: undefined,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };

  const issue = (res: ServerResponse): void => {
    issued += 1;
    const access = `at-${String(issued)}`;
    const refresh = `rt-${String(issued)}`;

    fake.valid.add(access);
    refreshTokens.add(refresh);
    json(res, 200, {
      access_token: access,
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: refresh,
    });
  };

  const mcp = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const token = req.headers.authorization?.replace(/^Bearer /u, "");

    const rpc = req.method === "POST" ? record(await body(req)) : {};

    if (rpc["method"] === "tools/call") await fake.onCall?.();

    if (token === undefined || !fake.valid.has(token)) {
      res
        .writeHead(401, {
          "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`,
          "content-type": "application/json",
        })
        .end(JSON.stringify({ error: "invalid_token", error_description: "No token provided" }));

      return;
    }

    if (req.method === "GET") return void res.writeHead(405).end();
    if (req.method === "DELETE") return void res.writeHead(204).end();
    const params = rpc["params"] === undefined ? {} : record(JSON.stringify(rpc["params"]));

    if (rpc["id"] === undefined) return void res.writeHead(202).end();
    const reply = (result: unknown): void =>
      json(res, 200, { jsonrpc: "2.0", id: rpc["id"], result });

    switch (rpc["method"]) {
      case "initialize":
        inits += 1;
        reply({
          protocolVersion: params["protocolVersion"] ?? "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "fake-linear", version: "1" },
        });
        break;
      case "tools/list":
        reply({
          tools: [
            {
              name: "whoami",
              description: "Says which token it was called with.",
              inputSchema: { type: "object" },
            },
          ],
        });
        break;
      case "tools/call":
        reply({ content: [{ type: "text", text: `called with ${token}` }] });
        break;
      default:
        json(res, 200, { jsonrpc: "2.0", id: rpc["id"], error: { code: -32_601, message: "no" } });
    }
  };

  const server: HttpServer = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", base);

      if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) {
        return json(res, 200, { resource: `${base}/mcp`, authorization_servers: [base] });
      }

      if (url.pathname === "/.well-known/oauth-authorization-server") {
        return json(res, 200, {
          issuer: base,
          authorization_endpoint: `${base}/authorize`,
          token_endpoint: `${base}/token`,
          registration_endpoint: `${base}/register`,
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none"],
        });
      }

      if (url.pathname === "/register" && req.method === "POST") {
        const metadata = record(await body(req));

        fake.registrations.push(metadata);

        return json(res, 201, {
          ...metadata,
          client_id: `client-${String(fake.registrations.length)}`,
        });
      }

      if (url.pathname === "/authorize") {
        const code = `code-${randomUUIDv7()}`;
        const redirect = url.searchParams.get("redirect_uri") ?? "";

        codes.set(code, {
          challenge: url.searchParams.get("code_challenge") ?? "",
          redirect,
          client: url.searchParams.get("client_id") ?? "",
        });
        const back = new URL(redirect);

        back.searchParams.set("code", code);
        back.searchParams.set("state", url.searchParams.get("state") ?? "");

        return void res.writeHead(302, { location: back.href }).end();
      }

      if (url.pathname === "/token" && req.method === "POST") {
        const form = new URLSearchParams(await body(req));
        const grant = form.get("grant_type") ?? "";

        fake.grants.push(grant);

        if (grant === "authorization_code") {
          const asked = codes.get(form.get("code") ?? "");
          const verifier = form.get("code_verifier") ?? "";
          const challenge = createHash("sha256").update(verifier).digest("base64url");

          codes.delete(form.get("code") ?? "");

          if (
            asked === undefined ||
            asked.challenge !== challenge ||
            asked.redirect !== form.get("redirect_uri") ||
            asked.client !== form.get("client_id")
          ) {
            return json(res, 400, { error: "invalid_grant" });
          }

          return issue(res);
        }

        if (grant === "refresh_token") {
          await fake.onRefresh?.();
          const presented = form.get("refresh_token") ?? "";

          if (fake.failRefresh || !refreshTokens.delete(presented)) {
            return json(res, 400, { error: "invalid_grant" });
          }

          return issue(res);
        }

        return json(res, 400, { error: "unsupported_grant_type" });
      }

      if (url.pathname === "/mcp") return mcp(req, res);
      res.writeHead(404).end();
    })().catch((error: unknown) => {
      if (!res.headersSent) res.writeHead(500);
      res.end(String(error));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();

  if (address === null || typeof address === "string") throw new Error("no port");
  base = `http://127.0.0.1:${String(address.port)}`;

  return Object.assign(fake, { url: `${base}/mcp` });
}

const stopping = new AbortController();
let rig: TestServer | undefined;
let engine: Server | undefined;
let hosted: Promise<unknown> | undefined;
let fake: FakeOAuthMcp | undefined;

function active(): { rig: TestServer; engine: Server; fake: FakeOAuthMcp } {
  if (rig === undefined || engine === undefined || fake === undefined) {
    throw new Error("The test server did not start.");
  }

  return { rig, engine, fake };
}

beforeAll(async () => {
  rig = await startServer();
  fake = await startFakeOAuthMcp();
  const host = extensionHost([]);
  const control = mcpControl();
  const worker = dial(rig.engineSocket, { extension: host.service, mcp: control.service });

  engine = dial(rig.engineSocket);
  hosted = Promise.all([
    host.register(worker, stopping.signal),
    followMcp(worker, host, "test", stopping.signal, new Map(), control).catch(() => undefined),
  ]).finally(() => worker.close());
}, SERVER_START_MS);

afterAll(async () => {
  stopping.abort();
  await hosted;
  engine?.close();
  await rig?.stop();
  await fake?.close();
});

async function mcpState(name: string): Promise<ExtensionsMCPState | undefined> {
  for await (const { servers } of active().rig.server.watch("mcp.watch", {})) {
    return servers.find((server) => server.name === name)?.state;
  }
}

async function callTool(tool: string): Promise<ChatsMessage> {
  const { rig: server, engine: worker } = active();
  const chat: IdChat = `chat_${randomUUIDv7()}`;

  await server.server.call("chats.create", { id: chat });
  await server.server.call("chats.send", { chat, id: `entry_${randomUUIDv7()}`, text: "go" });

  const claim = new AbortController();

  try {
    for await (const claimed of worker.watch(
      "runs.claim",
      { wait: true },
      { signal: claim.signal },
    )) {
      const run = claimed.run.id;

      try {
        await worker.call("runs.append", {
          run,
          id: `entry_${randomUUIDv7()}`,
          parts: [{ type: "tool_call", id: "c1", name: tool, input: {} }],
        });

        return (await worker.call("tools.call", { run, call: "c1" })).entry.message;
      } finally {
        await worker.call("runs.finish", { run }).catch(() => undefined);
      }
    }
  } finally {
    claim.abort();
  }

  throw new Error("runs.claim ended without a run.");
}

async function login(id: string, act: (step: ModelsStep) => Promise<void>): Promise<ModelsStep[]> {
  const steps: ModelsStep[] = [];

  for await (const step of active().rig.server.watch("mcp.login", {
    id,
    name: "linear",
    browser: "host",
  })) {
    steps.push(step);
    await act(step);
  }

  return steps;
}

async function authorizeInBrowser(page: string): Promise<string> {
  const answer = await fetch(page, { redirect: "manual" });
  const location = answer.headers.get("location");

  if (location === null) throw new Error(`the sign-in page answered ${String(answer.status)}`);

  return location;
}

test("an MCP server behind OAuth asks for sign-in, then its tools work, refresh, and ask again when refresh fails", async () => {
  const { rig: server, fake: linear } = active();

  await server.server.call("mcp.add", { name: "linear", url: linear.url });
  await expect.poll(() => mcpState("linear"), POLL).toBe("needs_sign_in");
  expect(linear.registrations).toEqual([]);

  const steps = await login("first", async (step) => {
    if (step.type !== "open" || step.url === undefined) return;
    const page = new URL(step.url);

    expect(page.pathname).toBe("/authorize");
    expect(page.searchParams.get("code_challenge_method")).toBe("S256");
    expect(new URL(page.searchParams.get("redirect_uri") ?? "").hostname).toBe("127.0.0.1");

    const callback = await fetch(await authorizeInBrowser(step.url));

    expect(await callback.text()).toContain("Authorization complete");
  });

  expect(steps.map((step) => step.type)).toEqual(["open", "paste", "done"]);
  expect(linear.registrations).toHaveLength(1);
  expect(linear.registrations[0]).toMatchObject({
    client_name: "Nyte",
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
  });
  await expect.poll(() => mcpState("linear"), POLL).toBe("connected");
  expect((await callTool("mcp__linear__whoami")).parts[0]?.text).toBe("called with at-1");

  let shown = "";
  for await (const servers of server.server.watch("mcp.watch", {})) {
    shown = JSON.stringify(servers);
    break;
  }

  expect(shown).not.toMatch(/at-1|rt-1|code-/u);
  const kept = await active().engine.call("blobs.read", { name: "mcp-auth" });

  expect(kept.value).toContain("rt-1");

  linear.valid.delete("at-1");
  expect((await callTool("mcp__linear__whoami")).parts[0]?.text).toBe("called with at-2");
  expect(linear.grants).toEqual(["authorization_code", "refresh_token"]);

  linear.valid.delete("at-2");
  linear.failRefresh = true;
  const refused = await callTool("mcp__linear__whoami");

  expect(refused.outcome).toBe("error");
  expect(refused.parts[0]?.text).toContain("needs the user to sign in again");
  await expect.poll(() => mcpState("linear"), POLL).toBe("needs_sign_in");
  linear.failRefresh = false;
}, 30_000);

test("a browser that can't reach this machine signs in by pasting the URL it ended on, and a canceled sign-in fails", async () => {
  const { rig: server } = active();

  await expect.poll(() => mcpState("linear"), POLL).toBe("needs_sign_in");

  const canceled = await login("canceled", async (step) => {
    if (step.type === "open") await server.server.call("mcp.cancel", { id: "canceled" });
  });

  expect(canceled.at(-1)).toMatchObject({ type: "failed", message: "The sign-in was cancelled." });

  let landed = "";
  const pasted = await login("pasted", async (step) => {
    if (step.type === "open" && step.url !== undefined) {
      landed = await authorizeInBrowser(step.url);
    }
    if (step.type === "paste") {
      await expect(
        server.server.call("mcp.answer", {
          id: "pasted",
          value: "http://127.0.0.1:1/elsewhere?code=x",
        }),
      ).resolves.toEqual({});
    }
  }).catch((error: unknown) => error);

  expect(pasted).toEqual([
    expect.objectContaining({ type: "open" }),
    expect.objectContaining({ type: "paste" }),
    expect.objectContaining({
      type: "failed",
      message: expect.stringContaining("does not match this sign-in's redirect URI"),
    }),
  ]);

  const signed = await login("pasted-right", async (step) => {
    if (step.type === "open" && step.url !== undefined) {
      landed = await authorizeInBrowser(step.url);
    }
    if (step.type === "paste") {
      await server.server.call("mcp.answer", { id: "pasted-right", value: landed });
    }
  });

  expect(signed.at(-1)?.type).toBe("done");
  await expect.poll(() => mcpState("linear"), POLL).toBe("connected");
  expect((await callTool("mcp__linear__whoami")).parts[0]?.text).toMatch(/^called with at-\d+$/u);
}, 30_000);

test("reconnect restarts an MCP server", async () => {
  const { rig: server, fake: linear } = active();

  await expect.poll(() => mcpState("linear"), POLL).toBe("connected");
  const before = linear.inits();

  await server.server.call("mcp.reconnect", { name: "linear" });
  await expect.poll(() => linear.inits(), POLL).toBe(before + 1);
  await expect.poll(() => mcpState("linear"), POLL).toBe("connected");
}, 30_000);

test("when a sign-in is refused, every call going says to sign in again, not only the first", async () => {
  const { fake: linear } = active();
  const arrived = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();

  await expect.poll(() => mcpState("linear"), POLL).toBe("connected");
  linear.valid.clear();
  linear.failRefresh = true;
  linear.onCall = () => {
    linear.onCall = undefined;
    arrived.resolve();

    return released.promise;
  };
  const slow = callTool("mcp__linear__whoami");

  await arrived.promise;
  const refused = await callTool("mcp__linear__whoami");

  released.resolve();
  for (const call of [refused, await slow]) {
    expect(call.parts[0]?.text).toContain("needs the user to sign in again");
    expect(call.outcome).toBe("error");
  }
  await expect.poll(() => mcpState("linear"), POLL).toBe("needs_sign_in");
}, 30_000);

test.each(["mcp.logout", "mcp.remove"] as const)(
  "a refresh that is going when %s forgets the sign-in doesn't bring it back",
  async (forget) => {
    const { rig: server, engine: worker, fake: linear } = active();
    const arrived = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();

    linear.failRefresh = false;
    await server.server.call("mcp.add", { name: "linear", url: linear.url });
    await expect.poll(() => mcpState("linear"), POLL).toBe("needs_sign_in");
    await login(forget, async (step) => {
      if (step.type === "open" && step.url !== undefined) {
        await fetch(await authorizeInBrowser(step.url));
      }
    });
    await expect.poll(() => mcpState("linear"), POLL).toBe("connected");

    linear.valid.clear();
    linear.onRefresh = () => {
      linear.onRefresh = undefined;
      arrived.resolve();

      return released.promise;
    };
    const call = callTool("mcp__linear__whoami");

    await arrived.promise;
    await server.server.call(forget, { name: "linear" });
    released.resolve();
    await call;

    const store = oauthStore(worker, "linear", linear.url);

    await store.withRefreshLock(() => Promise.resolve());
    expect(await store.load()).toBeUndefined();
  },
  30_000,
);
