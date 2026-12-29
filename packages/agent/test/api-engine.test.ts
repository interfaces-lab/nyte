import { randomUUIDv7 } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Server as HttpServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { first } from "@nyte-ai/sdk/server";
import type { ModelsProvider, ModelsStep, ModelsView } from "@nyte-ai/sdk/server";
import { apiEngine } from "../src/api/engine.ts";
import type { Clock } from "../src/api/loop.ts";
import { dig, fakeProvider } from "./api/fake-provider.ts";
import type { Asked, FakeProvider, Reply } from "./api/fake-provider.ts";
import { sendTo, settle } from "./chats.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";
import type { Rig } from "./rig.ts";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const FILE_SECRET = "sk-file-secret-123";
let overloads = 2;

function answer(asked: Asked): Reply {
  if (asked.system.startsWith("You name conversations")) return { text: "Fetch timeout on CI" };
  if (asked.system.startsWith("You are summarizing")) {
    return { text: `A summary of: ${asked.said.slice(0, 30)}` };
  }
  if (asked.last === "tool") return { text: `The tool said: ${asked.said.trim()}` };
  if (asked.said.startsWith("run ")) {
    return {
      text: "Running it.",
      calls: [
        { id: `call_${asked.said.length}`, name: "shell", input: { command: asked.said.slice(4) } },
      ],
    };
  }
  if (asked.said.startsWith("build then read ")) {
    const path = asked.said.slice("build then read ".length);
    return {
      calls: [
        {
          id: "call_build",
          name: "shell",
          input: { command: `sleep 0.3; echo built > '${path}'` },
        },
        { id: "call_read", name: "read", input: { path } },
      ],
    };
  }
  if (asked.said === "overloaded twice" && overloads-- > 0) {
    return { status: 529, error: "Overloaded" };
  }
  if (asked.said === "write forever") {
    return { calls: [{ id: "call_slow", name: "edit", input: { path: "a.ts" } }], hang: true };
  }
  if (asked.said === "refused") return { status: 400, error: "The model refused the request." };
  if (asked.said === "out of credit") {
    return {
      status: 402,
      error: "You are out of credit.",
      headers: { "anthropic-ratelimit-unified-reset": "1925000000" },
    };
  }
  if (
    asked.said === "too much" &&
    !String(dig(asked.body, "messages", 0, "content", 0, "text")).includes("summarized")
  ) {
    return { status: 400, error: "prompt is too long: 9 > 1" };
  }
  if (asked.said === "revoked since" && asked.headers.authorization === "Bearer access-2") {
    return { status: 401, error: "token revoked" };
  }
  if (asked.said === "revoked for good") return { status: 401, error: "token revoked" };
  if (asked.headers.authorization === "Bearer stale") return { status: 401, error: "expired" };
  return {
    thinking: "Considering.",
    text: `${asked.model} over ${asked.api} heard: ${asked.said}`,
  };
}

const clock: Clock & { readonly slept: number[] } = {
  slept: [],
  now: () => 0,
  async sleep(ms, signal) {
    signal.throwIfAborted();
    clock.slept.push(ms);
  },
};

const tokenRequests: { readonly url: string; readonly body: Record<string, string> }[] = [];

let modelsDown = false;

let tokenOutages = 0;

let planUsed = 12;

const routed: typeof fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url === `${acme.url}/v1/models`) {
    if (modelsDown) throw new TypeError("fetch failed");
    const auth = new Headers(init?.headers).get("authorization");
    return auth === "Bearer sk-wrong"
      ? new Response("no", { status: 401 })
      : Response.json({ data: [{ id: "u-1" }, { id: "u-2" }] });
  }
  if (url.endsWith("/api/oauth/usage")) {
    return Response.json({
      five_hour: { utilization: planUsed, resets_at: "2030-01-01T00:00:00Z" },
    });
  }
  if (url !== "https://platform.claude.com/v1/oauth/token") return fetch(input, init);
  if (tokenOutages > 0) {
    tokenOutages -= 1;
    return new Response("unavailable", { status: 503 });
  }
  const body: Record<string, string> = JSON.parse(
    typeof init?.body === "string" ? init.body : "{}",
  );
  tokenRequests.push({ url, body });
  return Response.json({
    access_token: `access-${tokenRequests.length}`,
    refresh_token: `refresh-${tokenRequests.length}`,
    expires_in: tokenRequests.length === 1 ? 0 : 3600,
  });
};

let acme: FakeProvider;
let proxy: FakeProvider;
let catalogServer: HttpServer;
let catalogRequests = 0;
let home: string;
let rig: Rig;

function catalog(): object {
  const url = `${acme.url}/v1`;
  const m = (id: string, api: string, extra: object = {}) => ({
    id,
    name: id.toUpperCase(),
    api,
    provider: "ignored",
    baseUrl: url,
    reasoning: true,
    input: ["text", "image"],
    cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 100_000,
    maxTokens: 8000,
    ...extra,
  });
  const keyed = (env: string) => [{ method: "api_key", env: [env] }];
  const row = (id: string, name: string, api: string, signIn: object[], models: object[]) => ({
    row: { id, name, api, signIn },
    models,
  });
  return {
    version: 1,
    providers: [
      row("acme-messages", "Acme Messages", "anthropic-messages", keyed("ACME_MESSAGES_KEY"), [
        m("m-1", "anthropic-messages"),
        m("m-2", "anthropic-messages"),
      ]),
      row("acme-responses", "Acme Responses", "openai-responses", keyed("ACME_RESPONSES_KEY"), [
        m("r-1", "openai-responses", { modes: ["fast"] }),
      ]),
      row(
        "acme-completions",
        "Acme Completions",
        "openai-completions",
        keyed("ACME_COMPLETIONS_KEY"),
        [m("c-1", "openai-completions")],
      ),
      row("unsigned", "Unsigned", "openai-responses", keyed("UNSIGNED_KEY"), [
        m("u-1", "openai-responses"),
      ]),
      row(
        "claude",
        "Claude",
        "anthropic-messages",
        [{ method: "oauth", flow: "anthropic" }, ...keyed("CLAUDE_KEY")],
        [m("claude-1", "anthropic-messages")],
      ),
      row("claude-code", "Imposter", "openai-responses", [], [m("x", "openai-responses")]),
      {
        row: {
          id: "some-acp-agent",
          name: "Some agent",
          signIn: [],
          agent: { version: "1", distribution: {} },
        },
        models: [],
      },
      row("half", "Half", "openai-responses", keyed("ACME_RESPONSES_KEY"), [
        m("spoken", "openai-responses"),
        m("unspoken", "google-generative-ai"),
      ]),
    ],
  };
}

beforeAll(async () => {
  acme = await fakeProvider(answer);
  proxy = await fakeProvider(answer);
  home = mkdtempSync(join(tmpdir(), "nyte-api-home-"));
  catalogServer = createServer((request, response) => {
    catalogRequests += 1;
    if (request.headers["if-none-match"] === '"v1"') {
      response.writeHead(304).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json", etag: '"v1"' });
    response.end(JSON.stringify(catalog()));
  });
  await new Promise<void>((listening) => catalogServer.listen(0, "127.0.0.1", listening));
  const address = catalogServer.address();
  if (address === null || typeof address === "string") throw new Error("The catalog has no port.");
  rig = await startRig((link) => [
    apiEngine({
      link,
      home,
      env: {
        ACME_MESSAGES_KEY: "sk-messages",
        ACME_RESPONSES_KEY: "sk-responses",
        ACME_COMPLETIONS_KEY: "sk-completions",
        PROXY_KEY: FILE_SECRET,
      },
      catalogUrl: `http://127.0.0.1:${address.port}/v1/catalog.json`,
      fetch: routed,
      clock,
      log: () => undefined,
    }),
  ]);
  await rig.published((providers) => providers.some((each) => each.id === "acme-messages"));
}, SERVER_START_MS);

afterAll(async () => {
  await rig.stop();
  await acme.close();
  await proxy.close();
  catalogServer.closeAllConnections();
  catalogServer.close();
  rmSync(home, { recursive: true, force: true });
});

const turns = (fake: FakeProvider): Asked[] =>
  fake.asked.filter((asked) => !asked.system.startsWith("You name conversations"));
const view = (): Promise<ModelsView> => first(rig.server, "models.watch", {});
const provider = async (id: string): Promise<ModelsProvider | undefined> =>
  (await view()).providers.find((each) => each.id === id);
const chatOn = (
  providerId: string,
  modelId: string,
  extra: { readonly untitled?: boolean; readonly thinking?: "high" } = {},
) =>
  rig.newChat({
    model: { provider: providerId, id: modelId },
    title: extra.untitled === true ? undefined : "A named chat",
    thinking: extra.thinking,
  });

async function say(providerId: string, modelId: string, text: string, thinking?: "high") {
  const { chat, events } = await chatOn(providerId, modelId, { thinking });
  return rig.ask(chat, events, text);
}

async function configure(
  config: unknown,
  ready: (view: ModelsView) => boolean,
): Promise<ModelsView> {
  writeFileSync(
    join(home, "models.json"),
    typeof config === "string" ? config : JSON.stringify(config),
  );
  for await (const shown of rig.server.watch("models.watch", {}, { signal: rig.signal })) {
    if (ready(shown)) return shown;
  }
  throw new Error("models.watch ended.");
}

async function signIn(
  login: { provider: string; method: string; browser?: string; label?: string },
  answers: (step: ModelsStep, seen: readonly ModelsStep[]) => string,
): Promise<ModelsStep[]> {
  const id = `login-${Math.random()}`;
  const steps: ModelsStep[] = [];
  for await (const step of rig.server.watch(
    "accounts.login",
    { id, ...login },
    { signal: rig.signal },
  )) {
    steps.push(step);
    if (step.type === "paste" || step.type === "choose") {
      await rig.server.call("accounts.answer", { id, value: answers(step, steps) });
    }
  }
  return steps;
}

test("every provider is an api provider with one ID, and one that can't be signed lists no models", async () => {
  const { providers, problems } = await view();
  expect(
    providers.map(({ id, kind, configured, models }) => [
      id,
      kind,
      configured,
      models.map((each) => each.id),
    ]),
  ).toEqual([
    ["acme-messages", "api", true, ["m-1", "m-2"]],
    ["acme-responses", "api", true, ["r-1"]],
    ["acme-completions", "api", true, ["c-1"]],
    ["unsigned", "api", false, []],
    ["claude", "api", false, []],
    ["half", "api", true, ["spoken"]],
  ]);
  expect(problems).toBeUndefined();
  expect(providers.find((each) => each.id === "claude")?.sign_in).toEqual([
    { method: "oauth", name: "Claude Pro or Max", subscription: true },
    { method: "api_key", name: "API key" },
  ]);
  expect(providers.find((each) => each.id === "acme-responses")?.models[0]).toMatchObject({
    modes: ["fast"],
  });
});

test("every model listed does a turn, honoring thinking level, fast mode, and auth headers", async () => {
  const listed = [
    ...(await view()).providers.flatMap((each) =>
      each.models.map((offered) => [each.id, offered.id] as const),
    ),
    ["acme-responses", "r-1-fast"] as const,
  ];
  expect(listed.length).toBeGreaterThan(5);
  for (const [providerId, modelId] of listed) {
    const { run, landed } = await say(
      providerId,
      modelId,
      "hello",
      modelId === "r-1" ? "high" : undefined,
    );
    expect(run, `${providerId}/${modelId}`).toMatchObject({ status: "completed" });
    expect(landed.at(-1), `${providerId}/${modelId}`).toMatch(
      /^assistant: \(thinking Considering\.\) \S+ over \S+ heard: hello$/u,
    );
  }
  expect(acme.asked.find((asked) => asked.body["service_tier"] === "priority")).toMatchObject({
    model: "r-1",
    api: "openai-responses",
  });
  expect(
    acme.asked.find((asked) => asked.model === "r-1" && asked.body["service_tier"] === undefined)
      ?.body["reasoning"],
  ).toEqual({ effort: "high", summary: "auto" });
  expect(acme.asked.find((asked) => asked.model === "c-1")?.headers.authorization).toBe(
    "Bearer sk-completions",
  );
  expect(acme.asked.find((asked) => asked.model === "m-1")?.headers["x-api-key"]).toBe(
    "sk-messages",
  );
});

test("the model's tool call runs on the server, and a later run replays the chat to the model", async () => {
  const { chat, events } = await chatOn("acme-messages", "m-1");
  const first = await rig.ask(chat, events, "run echo from-the-server");
  expect(first.run).toMatchObject({ status: "completed" });
  expect(first.landed.slice(1)).toEqual([
    'assistant: Running it. shell {"command":"echo from-the-server"}',
    "tool ok: from-the-server\n",
    "assistant: The tool said: from-the-server",
  ]);
  const second = await rig.ask(chat, events, "hello");
  const replayed = JSON.stringify(acme.asked.at(-1)?.body);
  expect(second.run).toMatchObject({ status: "completed" });
  expect(replayed).toContain("run echo from-the-server");
  expect(replayed).toContain("The tool said: from-the-server");
});

test("a read in the same message as a command sees what the command wrote", async () => {
  const { chat, events } = await chatOn("acme-messages", "m-1");
  const { landed } = await rig.ask(chat, events, `build then read ${join(home, "built.txt")}`);
  expect(landed.filter((line) => line.startsWith("tool"))).toEqual([
    "tool ok: ",
    "tool ok: 1\tbuilt",
  ]);
});

test("a call shows as its tool while the model still writes its input", async () => {
  const { chat, events } = await chatOn("acme-messages", "m-1");
  await sendTo(rig.server, chat, "write forever");

  let live = (await events.next()).live;
  while (live === undefined) live = (await events.next()).live;
  expect(live).toMatchObject({ items: [{ id: "call_slow", kind: "tool", name: "edit" }] });

  await rig.server.call("runs.stop", { chat, run: live.run });
});

test("a passing failure is retried and shown, and a failure for good fails with the provider's reason", async () => {
  overloads = 2;
  clock.slept.length = 0;
  expect((await say("acme-messages", "m-1", "overloaded twice")).run).toMatchObject({
    status: "completed",
  });
  expect(clock.slept).toEqual([2000, 4000]);
  const refused = await say("acme-responses", "r-1", "refused");
  expect(refused.run).toMatchObject({ status: "failed", failure: "provider" });
  expect(refused.run.error).toContain("The model refused the request.");
});

test("a run that fails on quota says when the provider said it resets", async () => {
  const spent = await say("acme-messages", "m-1", "out of credit");

  expect(spent.run).toMatchObject({ status: "failed", failure: "quota" });
  expect(Date.parse(spent.run.resets_at ?? "")).toBe(1_925_000_000_000);
});

test("a chat that has outgrown its model is summarized, and the run goes on from the summary", async () => {
  const { chat, events } = await chatOn("acme-messages", "m-1");
  await rig.ask(chat, events, "hello");
  const { run, landed } = await rig.ask(chat, events, "too much");
  expect(run).toMatchObject({ status: "completed" });
  expect(landed.at(-1)).toContain("heard: The conversation before this point was summarized");
  expect(JSON.stringify(await rig.server.call("chats.read", { chat }))).toContain(
    "A summary of: User: hello",
  );
});

test("attachments send images as images, other files by name, and missing images as a note", async () => {
  const folder = mkdtempSync(join(tmpdir(), "nyte-attach-"));
  const notes = join(folder, "notes.txt");
  const shot = join(folder, "shot.png");
  writeFileSync(shot, PNG);
  writeFileSync(notes, "remember the milk\n");
  const { chat, events } = await rig.newChat({
    folder,
    title: "A named chat",
    model: { provider: "acme-messages", id: "m-1" },
  });
  await rig.server.call("chats.send", {
    chat,
    id: `entry_${randomUUIDv7()}`,
    text: "look",
    files: [{ path: "shot.png" }, { path: notes }],
  });
  expect((await settle(rig.server, chat, events)).run).toMatchObject({ status: "completed" });
  expect(turns(acme).at(-1)).toMatchObject({
    images: 1,
    said: `lookAttached file: ${notes} (text/plain, 18 bytes)`,
  });
  rmSync(shot);
  expect((await rig.ask(chat, events, "and now?")).run).toMatchObject({ status: "completed" });
  expect(JSON.stringify(turns(acme).at(-1)?.body)).toMatch(
    new RegExp(
      `Attached file: ${shot} \\(image/png, ${PNG.length} bytes\\), which can no longer be read: `,
      "u",
    ),
  );
});

test("the system prompt holds the base sentence, project context, and workspace root, and SYSTEM.md replaces it", async () => {
  const trusted = async (files: Record<string, string>): Promise<string> => {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "nyte-prompt-")));
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, file)), { recursive: true });
      writeFileSync(join(folder, file), content);
    }
    await rig.server.call("workspace.trust", { folder, trusted: true });
    return folder;
  };
  const systemIn = async (folder: string): Promise<string | undefined> => {
    const { chat, events } = await rig.newChat({
      folder,
      title: "A named chat",
      model: { provider: "acme-responses", id: "r-1" },
    });
    expect((await rig.ask(chat, events, "hello")).run).toMatchObject({ status: "completed" });
    return turns(acme).at(-1)?.system;
  };
  const project = await trusted({ "AGENTS.md": "Project rules.\n" });
  expect(await systemIn(project)).toBe(
    [
      "<0000-system-prompt>\nYou are a coding agent running inside Nyte, working in the user's workspace.\n</0000-system-prompt>",
      `<0010-project-context>\nInstructions from the user and the project, in order; later files are more specific:\n\n# ${project}/AGENTS.md\n\nProject rules.\n</0010-project-context>`,
      `<0100-cwd>\nThe workspace root is ${project}. Tool paths are relative to it.\n</0100-cwd>`,
    ].join("\n\n"),
  );
  expect(
    await systemIn(
      await trusted({ ".nyte/SYSTEM.md": "Only this.", ".nyte/APPEND_SYSTEM.md": "And this." }),
    ),
  ).toBe("Only this.\n\nAnd this.");
});

test("a chat is named by its model, beside the run", async () => {
  const { chat, events } = await chatOn("acme-completions", "c-1", { untitled: true });
  await rig.ask(chat, events, "Why does fetch time out?\nIt hangs on CI.");
  while ((await rig.server.call("chats.read", { chat })).chat.title !== "Fetch timeout on CI") {
    await events.next();
  }
  expect(
    acme.asked.find((each) => each.system.startsWith("You name conversations"))?.said,
  ).toContain("<message>\nWhy does fetch time out?\nIt hangs on CI.\n</message>");
});

test("a key the owner pastes signs the provider in, and signing out takes its models away", async () => {
  expect(await provider("unsigned")).toMatchObject({ configured: false, models: [] });
  const steps = await signIn(
    { provider: "unsigned", method: "api_key", label: "Work" },
    () => "  sk-pasted  ",
  );
  expect(steps.map((step) => step.type)).toEqual(["paste", "done"]);
  expect(steps[0]).toMatchObject({ secret: true });
  const signedIn = await provider("unsigned");
  const account = signedIn?.accounts[0];
  expect(signedIn).toMatchObject({ configured: true, models: [{ id: "u-1" }] });
  expect(account).toMatchObject({ label: "Work", method: "api_key", active: true });
  expect((await say("unsigned", "u-1", "hello")).run).toMatchObject({ status: "completed" });
  expect(acme.asked.at(-1)?.headers.authorization).toBe("Bearer sk-pasted");
  expect(JSON.stringify(await view())).not.toContain("sk-pasted");
  await rig.server.call("accounts.rename", {
    provider: "unsigned",
    account: account?.id ?? "",
    label: "Home",
  });
  expect((await provider("unsigned"))?.accounts[0]).toMatchObject({ label: "Home" });
  await rig.server.call("accounts.remove", { provider: "unsigned", account: account?.id ?? "" });
  expect(await provider("unsigned")).toMatchObject({ configured: false, accounts: [], models: [] });
});

test("Claude OAuth gets tokens, refreshes on expiry or 401, reports limits, and never leaks tokens", async () => {
  const steps = await signIn(
    { provider: "claude", method: "oauth", browser: "elsewhere" },
    (step, seen) => {
      expect(step.message).toContain("Paste the code");
      const opened = new URL(seen.find((each) => each.type === "open")?.url ?? "");
      expect(opened.origin + opened.pathname).toBe("https://claude.ai/oauth/authorize");
      expect(opened.searchParams.get("redirect_uri")).toBe(
        "https://platform.claude.com/oauth/code/callback",
      );
      return `the-code#${opened.searchParams.get("state")}`;
    },
  );
  expect(steps.map((step) => step.type)).toEqual(["open", "paste", "waiting", "done"]);
  expect(tokenRequests[0]?.body).toMatchObject({
    grant_type: "authorization_code",
    code: "the-code",
  });
  expect(await provider("claude")).toMatchObject({
    configured: true,
    accounts: [{ label: "Claude Pro or Max", method: "oauth", active: true }],
    models: [{ id: "claude-1" }],
  });
  expect((await say("claude", "claude-1", "hello")).run).toMatchObject({ status: "completed" });
  expect(tokenRequests.map((req) => req.body["grant_type"])).toEqual([
    "authorization_code",
    "refresh_token",
  ]);
  expect(tokenRequests[1]?.body).toMatchObject({ refresh_token: "refresh-1" });
  expect(turns(acme).at(-1)?.headers.authorization).toBe("Bearer access-2");
  expect(turns(acme).at(-1)?.headers["anthropic-beta"]).toContain("oauth-2025-04-20");
  const waits = clock.slept.length;
  tokenOutages = 1;
  expect((await say("claude", "claude-1", "revoked since")).run).toMatchObject({
    status: "completed",
  });
  expect(clock.slept.slice(waits)).toEqual([2000]);
  expect(tokenRequests).toHaveLength(3);
  expect(tokenRequests[2]?.body).toMatchObject({
    grant_type: "refresh_token",
    refresh_token: "refresh-2",
  });
  expect(turns(acme).at(-1)?.headers.authorization).toBe("Bearer access-3");
  expect((await say("claude", "claude-1", "revoked for good")).run).toMatchObject({
    status: "failed",
    failure: "auth",
  });
  expect(tokenRequests).toHaveLength(4);
  const shown = await rig.published((providers) =>
    providers.some((each) => each.id === "claude" && each.limits !== undefined),
  );
  expect(shown.find((each) => each.id === "claude")?.limits?.windows).toEqual([
    {
      id: "five_hour",
      label: "5-hour",
      used_percent: 12,
      resets_at: Date.parse("2030-01-01T00:00:00Z"),
      window_minutes: 300,
    },
  ]);
  expect(JSON.stringify(await view())).not.toMatch(/access-\d|refresh-\d/u);
});

test("a plan's limits are read again when asked, however fresh, and the catalog isn't downloaded", async () => {
  const before = catalogRequests;

  planUsed = 34;
  await rig.server.call("models.refresh_limits", {});
  expect((await provider("claude"))?.limits?.windows[0]?.used_percent).toBe(34);
  expect(catalogRequests).toBe(before);
});

test("models.json hot-reloads replacements, custom providers, command keys, and refusals without leaking secrets", async () => {
  const rotated = join(home, "rotated");
  const { chat: droppedChat, events: droppedEvents } = await rig.newChat({ title: "A named chat" });
  await rig.server.call("chats.update", {
    chat: droppedChat,
    model: { provider: "half", id: "spoken" },
  });
  const beforeAcme = acme.asked.length;
  const shown = await configure(
    {
      providers: {
        "acme-messages": {
          name: "Acme through a proxy",
          baseUrl: `${proxy.url}/v1`,
          apiKey: "$PROXY_KEY",
          headers: { "x-team": "nyte" },
          models: [{ id: "m-2", name: "My M2" }, { id: "m-3" }],
        },
        half: { api: "openai-completions", baseUrl: `${proxy.url}/v1`, apiKey: FILE_SECRET },
        "codex-cli": { baseUrl: `${proxy.url}/v1`, api: "openai-completions", apiKey: FILE_SECRET },
        local: {
          baseUrl: `${proxy.url}/v1`,
          api: "openai-completions",
          apiKey: "local",
          models: [{ id: "qwen" }],
        },
        rotating: {
          baseUrl: `${proxy.url}/v1`,
          api: "openai-completions",
          apiKey: `!test -e ${rotated} && echo fresh || { touch ${rotated}; echo stale; }`,
          models: [{ id: "r-1" }],
        },
      },
    },
    (each) =>
      each.providers.some((p) => p.name === "Acme through a proxy") &&
      (each.problems ?? []).length >= 2,
  );
  expect(shown.providers.map((each) => each.id)).toEqual([
    "acme-messages",
    "acme-responses",
    "acme-completions",
    "unsigned",
    "claude",
    "local",
    "rotating",
  ]);
  expect((shown.problems ?? []).map((p) => p.provider)).toEqual(["half", "codex-cli"]);
  expect(shown.problems?.[0]?.message).toContain('List its models under "models"');
  expect(shown.problems?.[1]?.message).toContain("the ID of the Codex harness");
  expect(shown.providers[0]?.models.map(({ id, name }) => [id, name])).toEqual([
    ["m-1", "M-1"],
    ["m-2", "My M2"],
    ["m-3", "m-3"],
  ]);
  expect(JSON.stringify(shown)).not.toContain(FILE_SECRET);
  expect(JSON.stringify(shown)).not.toContain("PROXY_KEY");
  const unlisted = await rig.ask(droppedChat, droppedEvents, "hello");
  expect(unlisted.run).toMatchObject({ status: "failed" });
  expect(unlisted.run.error).toContain("No engine answers the provider half");
  for (const [providerId, modelId] of [
    ["acme-messages", "m-1"],
    ["acme-messages", "m-3"],
    ["local", "qwen"],
    ["rotating", "r-1"],
  ] as const) {
    expect((await say(providerId, modelId, "hello")).run, modelId).toMatchObject({
      status: "completed",
    });
  }
  expect(acme.asked).toHaveLength(beforeAcme);
  expect(
    turns(proxy).map((asked) => [
      asked.path,
      asked.model,
      asked.headers["x-api-key"] ?? asked.headers.authorization,
      asked.headers["x-team"],
    ]),
  ).toEqual([
    ["/v1/messages", "m-1", FILE_SECRET, "nyte"],
    ["/v1/messages", "m-3", FILE_SECRET, "nyte"],
    ["/v1/chat/completions", "qwen", "Bearer local", undefined],
    ["/v1/chat/completions", "r-1", "Bearer stale", undefined],
    ["/v1/chat/completions", "r-1", "Bearer fresh", undefined],
  ]);
  const broken = await configure(`{ "providers": { "x": { "apiKey": "${FILE_SECRET}" `, (each) =>
    (each.problems ?? []).some((problem) => problem.message.includes("isn't valid JSON")),
  );
  expect(broken.problems?.[0]?.message).toMatch(/isn't valid JSON \(line 1 column \d+\)/u);
  expect(JSON.stringify(broken)).not.toContain(FILE_SECRET);
  const cleared = await configure(
    "",
    (each) =>
      each.problems === undefined && each.providers.some((offered) => offered.id === "half"),
  );
  expect(cleared.providers.some((each) => each.id === "local")).toBe(false);
});

test("the catalog is asked for again with the copy's ETag, and an unchanged one keeps the list", async () => {
  const before = catalogRequests;
  await rig.server.call("models.refresh", {});
  expect(catalogRequests).toBe(before + 1);
  expect((await view()).providers.map((each) => each.id)).toContain("acme-completions");
});

test("a refused key leaves the provider signed out", async () => {
  expect(await provider("unsigned")).toMatchObject({ configured: false, models: [], offers: 1 });
  const refused = await signIn({ provider: "unsigned", method: "api_key" }, () => "sk-wrong");
  expect(refused.at(-1)).toMatchObject({
    type: "failed",
    message: expect.stringContaining("refused"),
  });
  expect(await provider("unsigned")).toMatchObject({ configured: false });
});

test("a key that can't be checked is saved, and the sign-in says so", async () => {
  modelsDown = true;

  try {
    const steps = await signIn({ provider: "unsigned", method: "api_key" }, () => "sk-unchecked");

    expect(steps.at(-1)?.type).toBe("done");
    expect(steps.at(-2)).toEqual({
      type: "waiting",
      message: "Unsigned couldn't be reached, so the key wasn't checked.",
    });
  } finally {
    modelsDown = false;
  }
});
