import { randomUUIDv7 } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Server as HttpServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { IdChat, ModelsProvider, ModelsStep, ModelsView } from "@nyte-ai/sdk/server";
import { apiEngine } from "../src/api/engine.ts";
import type { AwakeClock } from "../src/api/loop.ts";
import { dig, fakeProvider } from "./api/fake-provider.ts";
import type { Asked, FakeProvider, Reply } from "./api/fake-provider.ts";
import { settle } from "./chats.ts";
import type { Events } from "./chats.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";
import type { Rig } from "./rig.ts";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const FILE_SECRET = "sk-file-secret-123";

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

  if (asked.said === "overloaded twice" && overloads-- > 0) {
    return { status: 529, error: "Overloaded" };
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

  return {
    thinking: "Considering.",
    text: `${asked.model} over ${asked.api} heard: ${asked.said}`,
  };
}

let overloads = 2;

const clock: AwakeClock & { readonly slept: number[] } = {
  slept: [],
  now: () => 0,
  async sleep(ms, signal) {
    signal.throwIfAborted();
    clock.slept.push(ms);
  },
};

const tokenRequests: { readonly url: string; readonly body: Record<string, string> }[] = [];

const routed: typeof fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);

  if (url.endsWith("/api/oauth/usage")) {
    return Response.json({ five_hour: { utilization: 12, resets_at: "2030-01-01T00:00:00Z" } });
  }

  if (url !== "https://platform.claude.com/v1/oauth/token") return fetch(input, init);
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

function model(id: string, api: string, baseUrl: string, extra: object = {}): object {
  return {
    id,
    name: id.toUpperCase(),
    api,
    provider: "ignored",
    baseUrl,
    reasoning: true,
    input: ["text", "image"],
    cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 100_000,
    maxTokens: 8000,
    ...extra,
  };
}

function catalog(): object {
  const keyed = (env: string) => [{ method: "api_key", env: [env] }];

  return {
    version: 1,
    providers: [
      {
        row: {
          id: "acme-messages",
          name: "Acme Messages",
          api: "anthropic-messages",
          signIn: keyed("ACME_MESSAGES_KEY"),
        },
        models: [
          model("m-1", "anthropic-messages", `${acme.url}/v1`),
          model("m-2", "anthropic-messages", `${acme.url}/v1`),
        ],
      },
      {
        row: {
          id: "acme-responses",
          name: "Acme Responses",
          api: "openai-responses",
          signIn: keyed("ACME_RESPONSES_KEY"),
        },
        models: [model("r-1", "openai-responses", `${acme.url}/v1`, { modes: ["fast"] })],
      },
      {
        row: {
          id: "acme-completions",
          name: "Acme Completions",
          api: "openai-completions",
          signIn: keyed("ACME_COMPLETIONS_KEY"),
        },
        models: [model("c-1", "openai-completions", `${acme.url}/v1`)],
      },
      {
        row: {
          id: "unsigned",
          name: "Unsigned",
          api: "openai-responses",
          signIn: keyed("UNSIGNED_KEY"),
        },
        models: [model("u-1", "openai-responses", `${acme.url}/v1`)],
      },
      {
        row: {
          id: "claude",
          name: "Claude",
          api: "anthropic-messages",
          signIn: [
            { method: "oauth", flow: "anthropic" },
            { method: "api_key", env: ["CLAUDE_KEY"] },
          ],
        },
        models: [model("claude-1", "anthropic-messages", `${acme.url}/v1`)],
      },
      {
        row: { id: "claude-code", name: "Imposter", api: "openai-responses", signIn: [] },
        models: [model("x", "openai-responses", `${acme.url}/v1`)],
      },
      {
        row: {
          id: "some-acp-agent",
          name: "Some agent",
          signIn: [],
          agent: { version: "1", distribution: {} },
        },
        models: [],
      },
      {
        row: {
          id: "half",
          name: "Half",
          api: "openai-responses",
          signIn: keyed("ACME_RESPONSES_KEY"),
        },
        models: [
          model("spoken", "openai-responses", `${acme.url}/v1`),
          model("unspoken", "google-generative-ai", `${acme.url}/v1`),
        ],
      },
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
  await rig.published((providers) => providers.some((provider) => provider.id === "acme-messages"));
}, SERVER_START_MS);

afterAll(async () => {
  await rig.stop();
  await acme.close();
  await proxy.close();
  catalogServer.closeAllConnections();
  catalogServer.close();
  rmSync(home, { recursive: true, force: true });
});

function turns(fake: FakeProvider): Asked[] {
  return fake.asked.filter((asked) => !asked.system.startsWith("You name conversations"));
}

function view(): Promise<ModelsView> {
  return rig.server.call("models.list", {});
}

async function provider(id: string): Promise<ModelsProvider | undefined> {
  return (await view()).providers.find((each) => each.id === id);
}

async function chatOn(
  providerId: string,
  modelId: string,
  untitled?: "untitled",
): Promise<{ chat: IdChat; events: Events }> {
  return rig.newChat({
    model: { provider: providerId, id: modelId },
    title: untitled === undefined ? "A named chat" : undefined,
  });
}

async function say(providerId: string, modelId: string, text: string) {
  const { chat, events } = await chatOn(providerId, modelId);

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
    ["acme-responses", "api", true, ["r-1", "r-1-fast"]],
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
  expect(providers.find((each) => each.id === "acme-responses")?.models[1]).toMatchObject({
    name: "R-1 Fast",
    variant: { base: "r-1", modes: ["fast"] },
  });
});

test("every model listed does a turn", async () => {
  const { providers } = await view();
  const listed = providers.flatMap((each) =>
    each.models.map((offered) => [each.id, offered.id] as const),
  );

  expect(listed.length).toBeGreaterThan(5);

  for (const [providerId, modelId] of listed) {
    const { run, landed } = await say(providerId, modelId, "hello");

    expect(run, `${providerId}/${modelId}`).toMatchObject({ status: "completed" });
    expect(landed.at(-1), `${providerId}/${modelId}`).toMatch(
      /^assistant: \(thinking Considering\.\) \S+ over \S+ heard: hello$/u,
    );
  }

  const fast = acme.asked.find((asked) => asked.body["service_tier"] === "priority");

  expect(fast).toMatchObject({ model: "r-1", api: "openai-responses" });
  expect(acme.asked.find((asked) => asked.model === "c-1")?.headers.authorization).toBe(
    "Bearer sk-completions",
  );
  expect(acme.asked.find((asked) => asked.model === "m-1")?.headers["x-api-key"]).toBe(
    "sk-messages",
  );
});

test("a model that isn't listed fails its turn saying so, and never reaches a provider", async () => {
  const before = acme.asked.length;
  const { chat, events } = await rig.newChat({ title: "A named chat" });

  await rig.server.call("chats.update", { chat, model: { provider: "half", id: "spoken" } });
  writeFileSync(
    join(home, "models.json"),
    JSON.stringify({ providers: { half: { api: "openai-completions", baseUrl: "http://x" } } }),
  );
  for await (const shown of rig.server.watch("models.watch", {}, { signal: rig.signal })) {
    if (!shown.providers.some((each) => each.id === "half")) break;
  }

  const { run } = await rig.ask(chat, events, "hello");

  expect(run).toMatchObject({ status: "failed" });
  expect(run.error).toContain("No engine answers the provider half");
  expect(acme.asked).toHaveLength(before);
  await configure({ providers: {} }, (shown) => shown.providers.some((each) => each.id === "half"));
});

test("the model's tool call runs on the server, and a later run replays the chat to the model", async () => {
  for (const [providerId, modelId] of [
    ["acme-messages", "m-1"],
    ["acme-responses", "r-1"],
    ["acme-completions", "c-1"],
  ] as const) {
    const { chat, events } = await chatOn(providerId, modelId);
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
  }
});

test("a passing failure is retried and shown, and a failure for good fails the run with the provider's reason", async () => {
  overloads = 2;
  clock.slept.length = 0;
  const retried = await say("acme-messages", "m-1", "overloaded twice");

  expect(retried.run).toMatchObject({ status: "completed" });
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
  const read = await rig.server.call("chats.read", { chat });

  expect(JSON.stringify(read)).toContain("A summary of: User: hello");
});

test("an image sent with a message reaches the model as the image, another file as a line naming it, and one that is gone as a line saying so", async () => {
  const folder = mkdtempSync(join(tmpdir(), "nyte-attach-"));
  const notes = join(folder, "notes.txt");
  const shot = join(folder, "shot.png");

  writeFileSync(shot, PNG);
  writeFileSync(notes, "remember the milk\n");

  for (const [providerId, modelId] of [
    ["acme-messages", "m-1"],
    ["acme-responses", "r-1"],
    ["acme-completions", "c-1"],
  ] as const) {
    const { chat, events } = await rig.newChat({
      folder,
      title: "A named chat",
      model: { provider: providerId, id: modelId },
    });

    await rig.server.call("chats.send", {
      chat,
      id: `entry_${randomUUIDv7()}`,
      text: "look",
      files: [{ path: "shot.png" }, { path: notes }],
    });
    expect((await settle(rig.server, chat, events)).run).toMatchObject({ status: "completed" });
    expect(turns(acme).at(-1)).toMatchObject({ images: 1 });
    expect(turns(acme).at(-1)?.said).toBe(`lookAttached file: ${notes} (text/plain, 18 bytes)`);
  }

  const { chat, events } = await rig.newChat({
    folder,
    title: "A named chat",
    model: { provider: "acme-messages", id: "m-1" },
  });

  await rig.server.call("chats.send", {
    chat,
    id: `entry_${randomUUIDv7()}`,
    text: "",
    files: [{ path: shot }],
  });
  await settle(rig.server, chat, events);
  rmSync(shot);
  expect((await rig.ask(chat, events, "and now?")).run).toMatchObject({ status: "completed" });
  expect(JSON.stringify(turns(acme).at(-1)?.body)).toMatch(
    new RegExp(
      `Attached file ${shot} \\(image/png, ${PNG.length} bytes\\) can no longer be read: `,
      "u",
    ),
  );
});

test("the system prompt holds the base sentence, the project's instructions and the workspace root, and a folder's SYSTEM.md replaces it", async () => {
  const trusted = async (files: Record<string, string>): Promise<string> => {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "nyte-prompt-")));

    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), content);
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

test("a run is answered at the chat's own thinking level", async () => {
  const { chat, events } = await rig.newChat({
    title: "A named chat",
    model: { provider: "acme-responses", id: "r-1" },
    thinking: "high",
  });

  await rig.ask(chat, events, "hello");
  expect(turns(acme).at(-1)?.body["reasoning"]).toEqual({ effort: "high", summary: "auto" });
});

test("a chat is named by its model, beside the run", async () => {
  const { chat, events } = await chatOn("acme-completions", "c-1", "untitled");

  await rig.ask(chat, events, "Why does fetch time out?\nIt hangs on CI.");

  while ((await rig.server.call("chats.read", { chat })).chat.title !== "Fetch timeout on CI") {
    await events.next();
  }

  const asked = acme.asked.find((each) => each.system.startsWith("You name conversations"));

  expect(asked?.said).toContain("<message>\nWhy does fetch time out?\nIt hangs on CI.\n</message>");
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

test("Claude's own sign-in gets tokens with a pasted code, and a token that ran out or was refused is refreshed once", async () => {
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
  expect(tokenRequests.map((request) => request.body["grant_type"])).toEqual([
    "authorization_code",
    "refresh_token",
  ]);
  expect(tokenRequests[1]?.body).toMatchObject({ refresh_token: "refresh-1" });
  expect(turns(acme).at(-1)?.headers.authorization).toBe("Bearer access-2");
  expect(turns(acme).at(-1)?.headers["anthropic-beta"]).toContain("oauth-2025-04-20");

  expect((await say("claude", "claude-1", "revoked since")).run).toMatchObject({
    status: "completed",
  });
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

test("a models.json provider with a catalog provider's ID replaces it, and its requests go to its base URL", async () => {
  const before = acme.asked.length;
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
      },
    },
    (each) => each.providers.some((offered) => offered.name === "Acme through a proxy"),
  );
  const replaced = shown.providers.filter((each) => each.id === "acme-messages");

  expect(replaced).toHaveLength(1);
  expect(replaced[0]).toMatchObject({ kind: "api", configured: true });
  expect(replaced[0]?.models.map(({ id, name }) => [id, name])).toEqual([
    ["m-1", "M-1"],
    ["m-2", "My M2"],
    ["m-3", "m-3"],
  ]);
  expect(shown.problems).toBeUndefined();

  for (const modelId of ["m-1", "m-2", "m-3"]) {
    expect((await say("acme-messages", modelId, "hello")).run, modelId).toMatchObject({
      status: "completed",
    });
  }

  expect(acme.asked).toHaveLength(before);
  expect(
    turns(proxy).map((asked) => [
      asked.path,
      asked.model,
      asked.headers["x-api-key"],
      asked.headers["x-team"],
    ]),
  ).toEqual([
    ["/v1/messages", "m-1", FILE_SECRET, "nyte"],
    ["/v1/messages", "m-2", FILE_SECRET, "nyte"],
    ["/v1/messages", "m-3", FILE_SECRET, "nyte"],
  ]);
  expect(JSON.stringify(shown)).not.toContain(FILE_SECRET);
  expect(JSON.stringify(shown)).not.toContain("PROXY_KEY");
});

test("a custom provider that changes the wire format without its own models, or takes an agent's ID, is refused with an error", async () => {
  const shown = await configure(
    {
      providers: {
        "acme-responses": {
          api: "openai-completions",
          baseUrl: `${proxy.url}/v1`,
          apiKey: FILE_SECRET,
        },
        "codex-cli": {
          baseUrl: `${proxy.url}/v1`,
          api: "openai-completions",
          apiKey: FILE_SECRET,
          models: "never read",
        },
        antigravity: {
          baseUrl: `${proxy.url}/v1`,
          api: "openai-completions",
          models: [{ id: "gemini" }],
        },
        local: {
          baseUrl: `${proxy.url}/v1`,
          api: "openai-completions",
          apiKey: "local",
          models: [{ id: "qwen" }],
        },
      },
    },
    (each) => (each.problems ?? []).length >= 3,
  );

  expect(shown.providers.map((each) => each.id)).toEqual([
    "acme-messages",
    "acme-completions",
    "unsigned",
    "claude",
    "half",
    "local",
  ]);
  expect((shown.problems ?? []).map((problem) => problem.provider)).toEqual([
    "acme-responses",
    "codex-cli",
    "antigravity",
  ]);
  expect(shown.problems?.[0]?.message).toContain('List its models under "models"');
  expect(shown.problems?.[1]?.message).toContain("the ID of the Codex harness");
  expect(shown.problems?.[2]?.message).toContain("the ID of the Antigravity agent");
  expect(JSON.stringify(shown)).not.toContain(FILE_SECRET);

  expect(shown.providers.find((each) => each.id === "local")).toMatchObject({
    kind: "api",
    configured: true,
    models: [{ id: "qwen" }],
  });
  expect((await say("local", "qwen", "hello")).run).toMatchObject({ status: "completed" });
  expect(proxy.asked.at(-1)).toMatchObject({ path: "/v1/chat/completions", model: "qwen" });
  expect(proxy.asked.at(-1)?.headers.authorization).toBe("Bearer local");

  const cleared = await configure(
    "",
    (each) =>
      each.problems === undefined &&
      each.providers.some((offered) => offered.id === "acme-responses"),
  );

  expect(cleared.providers.some((each) => each.id === "local")).toBe(false);
});

test("the catalog is asked for again with the copy's ETag, and an unchanged one keeps the list", async () => {
  const before = catalogRequests;

  await rig.server.call("models.refresh", {});
  expect(catalogRequests).toBe(before + 1);
  expect((await view()).providers.map((each) => each.id)).toContain("acme-completions");
});
