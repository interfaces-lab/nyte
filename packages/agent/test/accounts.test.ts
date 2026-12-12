import { afterAll, beforeAll, expect, test } from "vitest";
import { createModels } from "@nyte-ai/ai";
import type { ModelsView, Server } from "@nyte-ai/sdk/server";
import { dial } from "@nyte-ai/sdk/server/node";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import {
  createLink,
  runManager,
  SCRIPTED_PROVIDER,
  scriptedEngine,
  accountsService,
  publishAccounts,
  serverCredentialStore,
} from "../src/index.ts";
import { VERSION } from "../src/version.ts";
import { followNewChat, sendTo, settle } from "./chats.ts";

const stopping = new AbortController();

const link = createLink();

const models = createModels({
  credentials: serverCredentialStore(link),
  builtinProviders: false,
});

models.addSignIn({
  id: "acme-device",
  name: "Acme account",
  async login(interaction) {
    interaction.notify({
      type: "device_code",
      userCode: "WXYZ-1234",
      verificationUri: "https://acme.test/device",
    });

    interaction.notify({ type: "progress", message: "Waiting for the browser" });

    const shown = await interaction.prompt({
      type: "secret",
      message: "Paste what the page shows",
    });

    if (shown !== "the-secret") throw new Error("That isn't what the page shows.");

    return { type: "oauth", access: "token-kept", refresh: "refresh-kept", expires: 4e12 };
  },
  refresh: async (credential) => credential,
  toAuth: async (credential) => ({ apiKey: credential.access }),
});

models.addProvider(SCRIPTED_PROVIDER);

models.addProvider({
  id: "acme",
  name: "Acme",
  api: "openai-responses",
  address: "https://acme.test/v1",
  signIn: [{ method: "oauth", flow: "acme-device" }],
  models: [
    {
      id: "wide-1",
      name: "Wide",
      contextWindow: 10_000,
      maxTokens: 1000,
      modes: ["fast"],
      cost: { input: 2, output: 7, cacheRead: 0.5, cacheWrite: 3 },
    },
  ],
});

let rig: TestServer;

let managed: Promise<void>;

beforeAll(async () => {
  rig = await startServer();

  managed = runManager({
    socket: rig.engineSocket,
    engines: [scriptedEngine()],
    version: VERSION,
    signal: stopping.signal,
    link,
    services: { models: accountsService(models) },
    serve: (server, signal) => publishAccounts(server, models, signal),
    log: () => undefined,
  });
}, SERVER_START_MS);

afterAll(async () => {
  stopping.abort();
  await managed;
  await rig.stop();
});

function anotherDevice(): Server {
  return dial(rig.engineSocket.replace("engine.sock", "nyte.sock"));
}

async function readAcme(): Promise<ModelsView["providers"][number] | undefined> {
  const view = await rig.server.call("models.list", {});

  return view.connected ? view.providers.find((provider) => provider.id === "acme") : undefined;
}

test("a sign-in started on one connection is finished from another, and the secret stays with the engine", async () => {
  await expect.poll(readAcme).toMatchObject({
    configured: false,
    sign_in: [{ method: "oauth", name: "Acme account" }],
    models: [
      {
        id: "wide-1",
        steer: true,
        modes: ["fast"],
        cost: { input: 2, output: 7, cache_read: 0.5, cache_write: 3 },
      },
      { id: "wide-1-fast", variant: { base: "wide-1", modes: ["fast"] } },
    ],
  });

  const login = { id: "login-1", provider: "acme", method: "oauth", browser: "elsewhere" };
  const phone = anotherDevice();
  const before: string[] = [];

  const suspended = (async () => {
    for await (const step of phone.watch("accounts.login", login)) {
      before.push(step.type);
      if (step.type === "paste") phone.close();
    }
  })();

  await expect(suspended).rejects.toMatchObject({ code: "unavailable" });
  expect(before).toEqual(["open", "waiting", "paste"]);

  const back = anotherDevice();
  const after: string[] = [];

  for await (const step of back.watch("accounts.login", login)) {
    after.push(step.code === undefined ? step.type : `${step.type} ${step.code}`);

    if (step.type === "paste") {
      expect(step.secret).toBe(true);
      await back.call("accounts.answer", { id: "login-1", value: "the-secret" });
    }
  }

  back.close();
  expect(after).toEqual(["open WXYZ-1234", "waiting", "paste", "done"]);

  const view = await rig.server.call("models.list", {});

  expect(view.providers.find((provider) => provider.id === "acme")).toMatchObject({
    configured: true,
    accounts: [{ label: "Default", method: "oauth", active: true }],
  });

  expect(JSON.stringify(view)).not.toMatch(/the-secret|token-kept|refresh-kept/u);
  expect(await models.getAuth("acme")).toMatchObject({ auth: { apiKey: "token-kept" } });
});

test("the owner renames and removes an account through the server", async () => {
  const account = (await readAcme())?.accounts[0]?.id ?? "";

  await rig.server.call("accounts.rename", { provider: "acme", account, label: "Work" });
  expect((await readAcme())?.accounts).toMatchObject([{ label: "Work" }]);

  await rig.server.call("accounts.remove", { provider: "acme", account });
  expect(await readAcme()).toMatchObject({ configured: false, accounts: [] });
});

test("a sign-in that is answered wrongly fails with the engine's reason, and one canceled fails too", async () => {
  const wrong: string[] = [];
  const login = { provider: "acme", method: "oauth" };

  for await (const step of rig.server.watch("accounts.login", { id: "login-2", ...login })) {
    wrong.push(step.type === "failed" ? `failed: ${step.message}` : step.type);

    if (step.type === "paste") {
      await rig.server.call("accounts.answer", { id: "login-2", value: "a guess" });
    }
  }

  expect(wrong.at(-1)).toMatch(/^failed: .*That isn't what the page shows\./u);

  const canceled: string[] = [];

  for await (const step of rig.server.watch("accounts.login", { id: "login-3", ...login })) {
    canceled.push(step.type);
    if (step.type === "paste") await rig.server.call("accounts.cancel", { id: "login-3" });
  }

  expect(canceled.at(-1)).toBe("failed");
});

test("a model the engine doesn't offer can't be chosen", async () => {
  await expect(
    rig.server.call("models.set_default", { model: { provider: "acme", id: "gone-1" } }),
  ).rejects.toMatchObject({ code: "bad_request" });

  await rig.server.call("models.set_default", { model: { provider: "acme", id: "wide-1" } });

  expect((await rig.server.call("models.list", {})).default).toEqual({
    model: { provider: "acme", id: "wide-1" },
  });
});

test("the scripted engine is a provider a chat can name", async () => {
  const view = await rig.server.call("models.list", {});

  expect(view.providers.find((provider) => provider.id === "scripted")).toMatchObject({
    agent: true,
    configured: true,
    models: [{ id: "scripted" }],
  });

  const { chat, events } = await followNewChat(rig.server, stopping.signal, {
    model: { provider: "scripted", id: "scripted" },
  });

  await sendTo(rig.server, chat, "say hi");

  expect(await settle(rig.server, chat, events)).toMatchObject({
    run: { status: "completed" },
    landed: ["user: say hi", "assistant: hi"],
  });
});
