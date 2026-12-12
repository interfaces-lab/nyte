import type { ModelsStep } from "@nyte-ai/sdk/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cancelLogin, runLogin } from "./login-attempts.ts";
import type { Login } from "./login-attempts.ts";

const opened: string[] = [];
let pageOpened = Promise.withResolvers<void>();

beforeEach(() => {
  pageOpened = Promise.withResolvers<void>();
  vi.stubGlobal("window", {
    nyteShell: {
      platform: "darwin",
      openExternal: (url: string) => {
        opened.push(url);
        pageOpened.resolve();
        return Promise.resolve();
      },
    },
  });
});

interface FakeLogin extends Login {
  readonly push: (...steps: ModelsStep[]) => void;
  readonly end: () => void;
  readonly answers: string[];
  readonly cancels: () => number;
}

function fakeLogin(): FakeLogin {
  const queue: ModelsStep[] = [];
  const answers: string[] = [];
  let ended = false;
  let wake: (() => void) | undefined;
  let cancels = 0;

  const steps = async function* (signal: AbortSignal): AsyncIterable<ModelsStep> {
    for (;;) {
      if (signal.aborted) return;
      const next = queue.shift();
      if (next !== undefined) {
        yield next;
        continue;
      }
      if (ended) return;
      await new Promise<void>((resolve) => {
        wake = resolve;
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    }
  };

  return {
    steps,
    answer: (value) => {
      answers.push(value);
      return Promise.resolve();
    },
    cancel: () => {
      cancels += 1;
      return Promise.resolve();
    },
    push: (...steps) => {
      queue.push(...steps);
      wake?.();
    },
    end: () => {
      ended = true;
      wake?.();
    },
    answers,
    cancels: () => cancels,
  };
}

afterEach(() => {
  opened.length = 0;
  vi.unstubAllGlobals();
});

test("an API key answers the paste step, and done connects", async () => {
  const login = fakeLogin();
  login.push({ type: "paste", secret: true, message: "Paste your API key" }, { type: "done" });

  await expect(runLogin("openai", { kind: "api_key", key: "sk-1" }, () => login)).resolves.toEqual({
    kind: "connected",
  });
  expect(login.answers).toEqual(["sk-1"]);
});

test("a browser sign-in opens the page, takes the first choice, and fails with the server's reason", async () => {
  const login = fakeLogin();
  login.push(
    { type: "open", url: "https://claude.ai/oauth/authorize?x=1" },
    { type: "choose", options: [{ id: "org-1", label: "Personal" }] },
    { type: "failed", message: "The code expired." },
  );

  await expect(runLogin("anthropic", { kind: "browser" }, () => login)).rejects.toThrow(
    "The code expired.",
  );
  expect(opened).toEqual(["https://claude.ai/oauth/authorize?x=1"]);
  expect(login.answers).toEqual(["org-1"]);
});

test("cancelling ends the sign-in on the server too", async () => {
  const login = fakeLogin();
  login.push({ type: "open", url: "https://auth.openai.com/authorize" });
  const outcome = runLogin("openai-codex", { kind: "browser" }, () => login);
  await pageOpened.promise;

  cancelLogin("openai-codex");

  await expect(outcome).resolves.toEqual({ kind: "cancelled" });
  expect(login.cancels()).toBe(1);
});
