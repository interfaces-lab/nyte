import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, onTestFinished, test } from "vitest";
import type { ModelsStep } from "@nyte-ai/sdk/server";
import { harnessEngine } from "../src/harness/engine.ts";
import { grokBuild } from "../src/harness/grok-build.ts";
import type { SignIn } from "../src/providers/provider.ts";
import { RunFailure } from "../src/run-failure.ts";
import { tempFolder } from "./agents.ts";
import { cursorBackend, cursorMachine } from "./fake-cursor.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";

async function setUp(extra: NodeJS.ProcessEnv = {}) {
  const machine = cursorMachine();
  const backend = await cursorBackend();
  const env = { ...machine.env, ...backend.env, ...extra };
  const harness = grokBuild({ folder: machine.folder, env });
  const authFile = path.join(machine.folder, "auth.json");
  const detect = () =>
    harness.detect({ env, signal: AbortSignal.timeout(10_000), log: () => undefined });

  return { machine, backend, env, harness, authFile, detect };
}

function writeAuth(authFile: string, fields: Record<string, unknown> = {}): void {
  mkdirSync(path.dirname(authFile), { recursive: true });
  writeFileSync(authFile, JSON.stringify({ version: 1, apiKey: "grok_stored", ...fields }));
}

function signInRequest(method: string, pasted = "") {
  const shown: ModelsStep[] = [];
  const request: SignIn = {
    provider: "grok-build",
    method,
    browser: "host",
    signal: AbortSignal.timeout(20_000),
    show: (step) => void shown.push(step),
    async ask(step) {
      shown.push(step);

      return pasted;
    },
  };

  return { request, shown };
}

describe("grokBuild in the engine", () => {
  test(
    "is listed with both ways to sign in, installs on demand, runs a chat, and resumes from the checkpoint",
    { timeout: SERVER_START_MS },
    async () => {
      const { machine, env, authFile } = await setUp();
      const harness = grokBuild({ folder: machine.folder, env });

      writeAuth(authFile);
      const rig = await startRig((link) => [
        harnessEngine({
          link,
          env,
          idleMs: 0,
          harnesses: [harness],
          log: () => undefined,
        }),
      ]);

      onTestFinished(() => rig.stop());
      const [listed] = await rig.published((providers) =>
        providers.some((provider) => provider.id === "grok-build" && provider.models.length > 0),
      );

      expect(listed).toMatchObject({
        id: "grok-build",
        kind: "harness",
        configured: true,
        sign_in: [
          { method: "agent", name: "Sign in with Grok Build" },
          { method: "api_key", name: "API key" },
        ],
        accounts: [{ label: "owner@example.com" }],
      });
      const { chat, events } = await rig.newChat({
        model: { provider: "grok-build", id: "grok-5" },
        folder: machine.home,
      });
      const first = await rig.ask(chat, events, "hello");

      expect(first.run.status).toBe("completed");
      expect(first.landed.join("")).toContain("Hello there.");
      const second = await rig.ask(chat, events, "hello");

      expect(second.run.status).toBe("completed");
      expect(machine.npmCalls()).toHaveLength(1);
      expect(harness.copy?.version()).toBe("1.7.0");
      const resumed = machine.sdkCalls("resume");
      expect(resumed).toHaveLength(1);
      expect(resumed).toHaveProperty("[0].agentId", expect.stringMatching(/^agent-/u));
      expect(machine.sdkCalls("create")[0]).toMatchObject({
        apiKey: "grok_stored",
        model: { id: "grok-5", params: [{ id: "effort", value: "medium" }, {}, {}] },
        local: { cwd: machine.home },
      });
    },
  );
});

describe("grokBuild", () => {
  test("signed out, expired, or unreadable credentials stay signed out and reject open", async () => {
    const { machine, harness, env, authFile, detect } = await setUp();

    expect(await detect()).toEqual({
      unavailableReason:
        "Grok Build isn't signed in. Choose Sign in with Grok Build in the models settings, or set CURSOR_API_KEY, then refresh the models.",
      kind: "signed_out",
    });
    expect(harness.signInMethods).toEqual([
      { method: "agent", name: "Sign in with Grok Build" },
      { method: "api_key", name: "API key" },
    ]);
    expect(harness.heedsTrust).toBe(true);
    expect(machine.npmCalls()).toEqual([]);
    await expect(
      harness.open({
        cwd: tempFolder(),
        env,
        model: { id: "grok-5", modes: [] },
        log: () => undefined,
      }),
    ).rejects.toBeInstanceOf(RunFailure);

    writeAuth(authFile, { apiKeyExpiresAtMs: 1 });
    expect(await detect()).toEqual({
      unavailableReason: "Grok Build's sign-in has expired. Sign in again in the models settings.",
      kind: "signed_out",
    });
    writeAuth(authFile, { version: 2 });
    expect(await detect()).toMatchObject({ kind: "signed_out" });
  });

  test("with CURSOR_API_KEY it lists models, owner and usage, and tolerates hidden identity or usage", async () => {
    const { machine, backend, detect } = await setUp({ CURSOR_API_KEY: "grok_env" });

    expect(await detect()).toMatchObject({
      kind: "ready",
      models: [
        { id: "grok-5", thinking: ["low", "medium", "high"], modes: ["fast"] },
        { id: "composer-2" },
      ],
      accounts: [
        { id: "CURSOR_API_KEY", label: "owner@example.com", method: "api_key", active: true },
      ],
      limits: { windows: [{ id: "overall", used_percent: 42 }, {}, {}] },
    });
    expect(backend.requests[0]?.authorization).toBe("Bearer grok_env");
    expect(machine.npmCalls()).toEqual([]);

    backend.answer("/v1/me", 403, { message: "Hidden by your team." });
    backend.answer("/auth/exchange_user_api_key", 401, {});
    expect(await detect()).toMatchObject({
      kind: "ready",
      models: [{ id: "grok-5" }, { id: "composer-2" }],
      accounts: [{ label: "API key" }],
      limits: undefined,
    });
  });

  test("its usage is read again without its models", async () => {
    const { backend, env, harness, authFile } = await setUp();
    const limits = () =>
      harness.limits?.({ env, signal: AbortSignal.timeout(10_000), log: () => undefined });

    writeAuth(authFile);
    expect(await limits()).toMatchObject({
      windows: [{ id: "overall", used_percent: 42 }, {}, {}],
    });
    expect(backend.requests.map(({ path: route }) => route)).not.toContain("/v1/models");
  });

  test("a refused key, a plan that needs paying for and an unreachable backend each say so", async () => {
    const withKey = await setUp({ CURSOR_API_KEY: "grok_env" });

    withKey.backend.answer("/v1/models", 401, { message: "Bad key." });
    expect(await withKey.detect()).toMatchObject({
      kind: "problem",
      unavailableReason:
        "Grok Build refused CURSOR_API_KEY. Check the key, then refresh the models.",
    });
    const signedIn = await setUp();

    writeAuth(signedIn.authFile);
    signedIn.backend.answer("/v1/models", 401, { message: "Bad key." });
    expect(await signedIn.detect()).toMatchObject({ kind: "signed_out" });
    signedIn.backend.answer("/v1/models", 403, {
      error: { code: "plan_required", message: "Pay" },
    });
    expect(await signedIn.detect()).toMatchObject({
      kind: "plan_required",
      unavailableReason:
        "Grok Build needs a paid plan to run in Nyte. Upgrade the account, or sign in with another one.",
    });
    signedIn.backend.answer("/v1/models", 502, {});
    expect(await signedIn.detect()).toMatchObject({
      kind: "problem",
      unavailableReason: "Grok Build's models couldn't be read: /v1/models answered 502.",
    });

    const unreachable = await setUp({
      CURSOR_API_KEY: "grok_env",
      CURSOR_BACKEND_URL: "http://127.0.0.1:1",
    });

    expect(await unreachable.detect()).toMatchObject({ kind: "problem" });
  });

  test("signing in installs the SDK first, shows Grok Build's page, and keeps the key it made", async () => {
    const { machine, harness, env, authFile, detect } = await setUp();
    const { request, shown } = signInRequest("agent");

    await harness.signIn?.(request, env);

    expect(shown).toEqual([
      { type: "waiting", message: "Installing Grok Build first, which takes a minute or so." },
      {
        type: "open",
        url: "https://cursor.test/login/abc",
        message: "Open this page and sign in to Grok Build.",
      },
    ]);
    expect(machine.npmCalls()).toHaveLength(1);
    expect(machine.sdkCalls("login")).toMatchObject([{ apiKeyName: "Nyte" }]);
    expect(JSON.parse(readFileSync(authFile, "utf8"))).toMatchObject({ apiKey: "grok_signed_in" });
    expect(await detect()).toMatchObject({ accounts: [{ id: "signed-in", method: "agent" }] });
  });

  test("a sign-in that can't make a key says what the team may restrict", async () => {
    const { harness, env } = await setUp({ FAKE_CURSOR_LOGIN: "nokey" });

    await expect(harness.signIn?.(signInRequest("agent").request, env)).rejects.toThrow(
      "the team's settings may restrict them",
    );
  });

  test("a pasted API key is checked before it is kept with owner-only permissions", async () => {
    const { backend, harness, env, authFile } = await setUp();

    backend.answer("/v1/models", 401, { message: "Bad key." });
    await expect(
      harness.signIn?.(signInRequest("api_key", "grok_bad").request, env),
    ).rejects.toThrow("refused that key");
    expect(existsSync(authFile)).toBe(false);
    backend.answer("/v1/models", 200, { items: [] });
    const { request, shown } = signInRequest("api_key", " grok_good ");

    await harness.signIn?.(request, env);
    expect(shown).toMatchObject([{ type: "paste", secret: true }]);
    expect(JSON.parse(readFileSync(authFile, "utf8"))).toMatchObject({
      version: 1,
      apiKey: "grok_good",
    });
    expect(statSync(authFile).mode & 0o777).toBe(0o600);
  });

  test("with CURSOR_API_KEY set, signing in or out says to change the environment", async () => {
    const { harness, env } = await setUp({ CURSOR_API_KEY: "grok_env" });

    await expect(harness.signIn?.(signInRequest("agent").request, env)).rejects.toThrow(
      "CURSOR_API_KEY",
    );
    await expect(harness.signOut?.(env, AbortSignal.timeout(5000))).rejects.toThrow(
      "CURSOR_API_KEY",
    );
  });

  test("signing out goes through the SDK's logout, or just forgets the key when there is no SDK", async () => {
    const bare = await setUp();

    writeAuth(bare.authFile);
    await bare.harness.signOut?.(bare.env, AbortSignal.timeout(5000));
    expect(existsSync(bare.authFile)).toBe(false);
    const { machine, harness, env, authFile } = await setUp();

    await harness.signIn?.(signInRequest("agent").request, env);
    await harness.signOut?.(env, AbortSignal.timeout(10_000));
    expect(machine.sdkCalls("logout")).toHaveLength(1);
    expect(existsSync(authFile)).toBe(false);
  });
});
