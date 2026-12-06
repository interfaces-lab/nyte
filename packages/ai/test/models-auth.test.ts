import { describe, expect, it, vi } from "vitest";
import { storedAccounts } from "./credential-fixture.ts";
import { InMemoryCredentialStore } from "../src/auth/credential-store.ts";
import type { CredentialStore, OAuthCredential } from "../src/auth/types.ts";
import { context, testFlow, testModels, testRow } from "./models-fixture.ts";
import type { ProviderCall } from "./models-fixture.ts";

describe("Models runtime auth", () => {
  it("cancels queued credential mutations without running them later", async () => {
    const credentials = new InMemoryCredentialStore();
    let finishFirst: (() => void) | undefined;
    const firstBlocked = new Promise<void>((resolve) => {
      finishFirst = resolve;
    });
    let secondRan = false;
    const first = credentials.modify("p1", async () => {
      await firstBlocked;
      return storedAccounts({ type: "api_key", key: "first" });
    });
    const controller = new AbortController();
    const second = credentials.modify(
      "p1",
      async () => {
        secondRan = true;
        return storedAccounts({ type: "api_key", key: "second" });
      },
      { signal: controller.signal },
    );

    controller.abort();
    await expect(second).rejects.toMatchObject({ name: "AbortError" });
    finishFirst?.();
    await first;
    await credentials.modify("p1", async (current) => current);

    expect(secondRan).toBe(false);
    expect(await credentials.read("p1")).toEqual(storedAccounts({ type: "api_key", key: "first" }));
  });

  it("passes cancellation to OAuth refresh and keeps a token that rotated anyway", async () => {
    const credentials = new InMemoryCredentialStore();
    const previous: OAuthCredential = {
      type: "oauth",
      access: "old",
      refresh: "old-refresh",
      expires: 0,
    };
    await credentials.modify("p1", async () => storedAccounts(previous));
    let startRefresh: (() => void) | undefined;
    let finishRefresh: ((credential: typeof previous) => void) | undefined;
    const refreshStarted = new Promise<void>((resolve) => {
      startRefresh = resolve;
    });
    const blockedRefresh = new Promise<typeof previous>((resolve) => {
      finishRefresh = resolve;
    });
    let receivedSignal: AbortSignal | undefined;
    const models = testModels({
      credentials,
      flow: testFlow({
        refresh: async (_credential, signal) => {
          receivedSignal = signal;
          startRefresh?.();
          return blockedRefresh;
        },
      }),
    });
    const controller = new AbortController();
    const auth = models.getAuth("p1", { signal: controller.signal });
    await refreshStarted;
    controller.abort();

    await expect(auth).rejects.toMatchObject({ name: "AbortError" });
    expect(receivedSignal?.aborted).toBe(true);
    expect(receivedSignal?.reason).toBe(controller.signal.reason);
    const rotated = { ...previous, access: "new", expires: Date.now() + 60_000 };
    finishRefresh?.(rotated);
    await credentials.modify("p1", async (current) => current);
    expect(await credentials.read("p1")).toEqual(storedAccounts(rotated));
  });

  it("resolves auth: stored credential owns the provider, ambient only when nothing stored", async () => {
    const credentials = new InMemoryCredentialStore();
    const models = testModels({ credentials, env: { P1_KEY: "env-key" } });
    const model = models.getModel("p1", "model-a");

    if (model === undefined) throw new Error("p1 lists model-a");

    expect((await models.getAuth(model))?.auth.apiKey).toBe("env-key");
    expect((await models.getAuth(model.provider))?.auth.apiKey).toBe("env-key");
    expect((await models.getAuth(model, { apiKey: "explicit-key" }))?.auth.apiKey).toBe(
      "explicit-key",
    );

    await credentials.modify("p1", async () =>
      storedAccounts({
        type: "oauth",
        access: "oauth-token",
        refresh: "r",
        expires: Date.now() + 10 * 60_000,
      }),
    );
    const resolution = await models.getAuth(model.provider);
    expect(resolution?.auth.apiKey).toBe("oauth-token");
    expect(resolution?.source).toBe("OAuth");

    await credentials.modify("p1", async () =>
      storedAccounts({ type: "api_key", key: "stored-key" }),
    );
    const apiKeyResolution = await models.getAuth(model.provider);
    expect(apiKeyResolution?.auth.apiKey).toBe("stored-key");
    expect(apiKeyResolution?.source).toBe("stored credential");
  });

  it("checks provider auth without refreshing OAuth and filters available models", async () => {
    const credentials = new InMemoryCredentialStore();
    let refreshes = 0;
    const models = testModels({
      credentials,
      env: { AMBIENT_KEY: "env-key" },
      flow: testFlow({
        refresh: async (credential) => {
          refreshes++;
          return credential;
        },
      }),
      rows: [
        testRow("ambient", [{ method: "api_key", env: ["AMBIENT_KEY"] }]),
        testRow("missing", [{ method: "api_key", env: ["MISSING_KEY"] }]),
        testRow("oauth", [{ method: "oauth", flow: "test-flow" }]),
      ],
    });
    await credentials.modify("oauth", async () =>
      storedAccounts({
        type: "oauth",
        access: "expired",
        refresh: "refresh",
        expires: 0,
      }),
    );

    expect(await models.checkAuth("ambient")).toEqual({ source: "AMBIENT_KEY", type: "api_key" });
    expect(await models.checkAuth("missing")).toBeUndefined();
    expect(await models.checkAuth("oauth")).toEqual({ source: "OAuth", type: "oauth" });
    expect(refreshes).toBe(0);
    expect((await models.getAvailable()).map((model) => model.provider)).toEqual([
      "ambient",
      "oauth",
    ]);
    expect((await models.getAvailable("ambient")).map((model) => model.provider)).toEqual([
      "ambient",
    ]);
  });

  it("runs provider login and logout through the credential store", async () => {
    const credentials = new InMemoryCredentialStore();
    const models = testModels({ credentials });

    const credential = await models.login(
      "p1",
      "api_key",
      { prompt: async () => "logged-in", notify: () => {} },
      " Work ",
    );
    expect(credential).toEqual({ type: "api_key", key: "logged-in" });
    expect(await credentials.read("p1")).toMatchObject({
      active: expect.any(String),
      accounts: [{ id: expect.any(String), label: "Work", credential }],
    });

    await models.logout("p1");
    expect(await credentials.read("p1")).toBeUndefined();
  });

  it.each(["", " \t\n"])("rejects a blank API key before saving an account", async (key) => {
    const models = testModels({});

    await expect(
      models.login("p1", "api_key", { prompt: async () => key, notify: () => {} }),
    ).rejects.toThrow("Enter an API key.");
    expect(await models.listAccounts("p1")).toEqual([]);
  });

  it("a stored credential without a matching handler blocks ambient fallback", async () => {
    const credentials = new InMemoryCredentialStore();
    const models = testModels({
      credentials,
      env: { P1_KEY: "env-key" },
      rows: [testRow("p1", [{ method: "api_key", env: ["P1_KEY"] }])],
    });
    await credentials.modify("p1", async () =>
      storedAccounts({
        type: "oauth",
        access: "a",
        refresh: "r",
        expires: 0,
      }),
    );

    expect(await models.getAuth("p1")).toBeUndefined();
  });

  it.each([
    {
      label: "with less than five minutes remaining",
      expires: () => Date.now() + 60_000,
      options: undefined,
    },
    {
      label: "inside a caller's longer minimum validity",
      expires: () => Date.now() + 10 * 60_000,
      options: { minOAuthValidityMs: 30 * 60_000 },
    },
  ])(
    "refreshes oauth credentials $label and persists the rotated credential",
    async ({ expires, options }) => {
      const credentials = new InMemoryCredentialStore();
      const refresh = vi.fn(async (credential) => ({
        ...credential,
        access: "new-token",
        expires: Date.now() + 60 * 60_000,
      }));
      const models = testModels({ credentials, flow: testFlow({ refresh }) });
      await credentials.modify("p1", async () =>
        storedAccounts({
          type: "oauth",
          access: "old-token",
          refresh: "r",
          expires: expires(),
        }),
      );

      expect((await models.getAuth("p1", options))?.auth.apiKey).toBe("new-token");
      expect(refresh).toHaveBeenCalledOnce();
      expect(await credentials.read("p1")).toMatchObject({
        accounts: [{ credential: { type: "oauth", access: "new-token" } }],
      });
    },
  );

  it("rejects with code oauth when refresh fails, keeping the reason and the stored credential", async () => {
    const credentials = new InMemoryCredentialStore();
    const flow = testFlow({
      refresh: async () => {
        throw new Error("token refresh failed (400): invalid_grant");
      },
    });
    const models = testModels({ credentials, flow });
    await credentials.modify("p1", async () =>
      storedAccounts({
        type: "oauth",
        access: "old",
        refresh: "r",
        expires: 0,
      }),
    );

    await expect(models.getAuth("p1")).rejects.toMatchObject({
      code: "oauth",
      message: "OAuth refresh failed for p1: token refresh failed (400): invalid_grant",
    });
    expect(await credentials.read("p1")).toMatchObject({
      accounts: [{ credential: { type: "oauth", access: "old" } }],
    });
  });

  it("serializes concurrent OAuth refreshes through store.modify (no double refresh)", async () => {
    const credentials = new InMemoryCredentialStore();
    await credentials.modify("p1", async () =>
      storedAccounts({
        type: "oauth",
        access: "old",
        refresh: "r1",
        expires: 0,
      }),
    );

    let refreshes = 0;
    const refreshStarted = Promise.withResolvers<void>();
    const refreshReleased = Promise.withResolvers<void>();
    const flow = testFlow({
      refresh: async () => {
        refreshes++;
        refreshStarted.resolve();
        await refreshReleased.promise;
        return {
          type: "oauth",
          access: `new-${refreshes}`,
          refresh: "r2",
          expires: Date.now() + 60 * 60_000,
        };
      },
    });
    const models = testModels({ credentials, flow });

    const pending = Promise.all([models.getAuth("p1"), models.getAuth("p1")]);
    await refreshStarted.promise;
    refreshReleased.resolve();
    const [a, b] = await pending;
    expect(refreshes).toBe(1);
    expect(a?.auth.apiKey).toBe("new-1");
    expect(b?.auth.apiKey).toBe("new-1");
  });

  it("pins a request's token refresh to the account selected before a concurrent switch", async () => {
    const base = new InMemoryCredentialStore();
    await base.modify("p1", async () => ({
      active: "personal",
      accounts: [
        {
          id: "personal",
          label: "Personal",
          credential: {
            type: "oauth",
            access: "personal-old",
            refresh: "personal-refresh",
            expires: 0,
          },
        },
        {
          id: "work",
          label: "Work",
          credential: {
            type: "oauth",
            access: "work-token",
            refresh: "work-refresh",
            expires: Date.now() + 60 * 60_000,
          },
        },
      ],
    }));
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    let waiting = true;
    const credentials: CredentialStore = {
      read: (provider, options) => base.read(provider, options),
      list: (options) => base.list(options),
      async modify(provider, fn, options) {
        if (waiting) {
          waiting = false;
          entered.resolve();
          await resume.promise;
        }

        return base.modify(provider, fn, options);
      },
      delete: (provider, options) => base.delete(provider, options),
    };
    const models = testModels({
      credentials,
      flow: testFlow({
        refresh: async (credential) => ({
          ...credential,
          access: `${credential.access}-fresh`,
          expires: Date.now() + 60 * 60_000,
        }),
      }),
    });

    const auth = models.getAuth("p1");
    await entered.promise;
    await base.modify("p1", async (current) =>
      current ? { ...current, active: "work" } : undefined,
    );
    resume.resolve();

    expect(await auth).toMatchObject({
      accountId: "personal",
      auth: { apiKey: "personal-old-fresh" },
    });

    expect(await models.getAuth("p1")).toMatchObject({
      accountId: "work",
      auth: { apiKey: "work-token" },
    });
    expect(await models.listAccounts("p1")).toEqual([
      { providerId: "p1", id: "personal", label: "Personal", type: "oauth", active: false },
      { providerId: "p1", id: "work", label: "Work", type: "oauth", active: true },
    ]);
  });

  it("valid oauth tokens resolve without touching modify", async () => {
    let modifies = 0;
    const base = new InMemoryCredentialStore();
    const credentials: CredentialStore = {
      read: (pid) => base.read(pid),
      list: () => base.list(),
      modify: (pid, fn) => {
        modifies++;
        return base.modify(pid, fn);
      },
      delete: (pid) => base.delete(pid),
    };
    await base.modify("p1", async () =>
      storedAccounts({
        type: "oauth",
        access: "valid",
        refresh: "r",
        expires: Date.now() + 10 * 60_000,
      }),
    );
    const models = testModels({ credentials });

    expect((await models.getAuth("p1"))?.auth.apiKey).toBe("valid");
    expect(modifies).toBe(0);
  });

  it.each<{ name: string; credentials: CredentialStore }>([
    {
      name: "a credential store read failure",
      credentials: {
        read: async () => {
          throw new Error("disk on fire");
        },
        list: async () => [],
        modify: async () => undefined,
        delete: async () => {},
      },
    },
    {
      name: "a credential store modify failure",
      credentials: {
        read: async () =>
          storedAccounts({ type: "oauth", access: "old", refresh: "r", expires: 0 }),
        list: async () => [
          { providerId: "p1", type: "oauth", id: "default", label: "Default", active: true },
        ],
        modify: async () => {
          throw new Error("disk on fire");
        },
        delete: async () => {},
      },
    },
  ])("wraps $name in ModelsError", async (input) => {
    const models = testModels({ credentials: input.credentials, env: { P1_KEY: "env-key" } });
    await expect(models.getAuth("p1")).rejects.toMatchObject({ code: "auth" });
  });

  it("sends an explicit request API key and env through to the wire format", async () => {
    const calls: ProviderCall[] = [];
    const models = testModels({ calls });
    const model = models.getModel("p1", "model-a");

    if (model === undefined) throw new Error("p1 lists model-a");
    await models.completeSimple(model, context, {
      apiKey: "explicit-key",
      env: { ACCOUNT_ID: "acct" },
    });

    expect(calls[0]?.model.baseUrl).toBe("https://example.test/v1");
    expect(calls[0]?.options?.apiKey).toBe("explicit-key");
    expect(calls[0]?.options?.env).toEqual({ ACCOUNT_ID: "acct" });
  });
});
