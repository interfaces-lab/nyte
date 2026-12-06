import { afterAll, beforeAll, expect, test } from "vitest";
import { createModels } from "@nyte-ai/ai";
import { ServerError } from "@nyte-ai/sdk/server";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import {
  createLink,
  runManager,
  scriptedEngine,
  serverCredentialStore,
  serverModelsStore,
} from "../src/index.ts";
import { VERSION } from "../src/version.ts";

const stopping = new AbortController();

const link = createLink();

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
    log: () => undefined,
  });
}, SERVER_START_MS);

afterAll(async () => {
  stopping.abort();
  await managed;
  await rig.stop();
});

test("a key the engine keeps is used for a provider, and outlasts the store that wrote it", async () => {
  await serverCredentialStore(link).modify("acme", async () => ({
    active: "work",
    accounts: [{ id: "work", label: "Work", credential: { type: "api_key", key: "sk-kept" } }],
  }));

  const credentials = serverCredentialStore(link);
  const models = createModels({ credentials, builtinProviders: false });

  models.addProvider({
    id: "acme",
    name: "Acme",
    api: "openai-responses",
    address: "https://acme.test/v1",
    signIn: [{ method: "api_key" }],
  });

  expect(await models.getAuth("acme")).toMatchObject({ auth: { apiKey: "sk-kept" } });

  expect(await credentials.list()).toEqual([
    { providerId: "acme", id: "work", label: "Work", type: "api_key", active: true },
  ]);
});

test("two stores changing different providers at once both keep their change", async () => {
  const one = serverCredentialStore(link);
  const other = serverCredentialStore(link);

  const account = (key: string) => async () => ({
    active: "a",
    accounts: [{ id: "a", label: "A", credential: { type: "api_key" as const, key } }],
  });

  await Promise.all([one.modify("first", account("1")), other.modify("second", account("2"))]);

  expect(await one.read("first")).toMatchObject({ accounts: [{ credential: { key: "1" } }] });
  expect(await one.read("second")).toMatchObject({ accounts: [{ credential: { key: "2" } }] });

  await one.delete("first");
  expect(await other.read("first")).toBeUndefined();
});

test("a download the engine keeps is read back as it was written", async () => {
  await serverModelsStore(link).write("catalog", { data: { providers: [] }, etag: "v1" });

  expect(await serverModelsStore(link).read("catalog")).toEqual({
    data: { providers: [] },
    etag: "v1",
  });

  expect(await serverModelsStore(link).read("never")).toBeUndefined();
});

test("the owner's connection is denied what the engine keeps", async () => {
  const denied = rig.server.call("blobs.read", { name: "credentials" });

  await expect(denied).rejects.toBeInstanceOf(ServerError);
  await expect(denied).rejects.toMatchObject({ code: "denied" });
});
