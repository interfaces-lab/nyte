import type { ModelsStep } from "@nyte-ai/sdk/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { answerLogin, cancelLogin, loginAttempt, runLogin } from "./login-attempts.ts";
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
  readonly answers: string[];
  readonly cancels: () => number;
}

function fakeLogin(): FakeLogin {
  const queue: ModelsStep[] = [];
  const answers: string[] = [];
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

async function asked(key: string, kind: "choice" | "prompt"): Promise<void> {
  await vi.waitFor(() => {
    if (loginAttempt(key)?.asked?.kind !== kind) throw new Error(`no ${kind} yet`);
  });
}

test("a choose step waits for the user, and sends the ID of the option chosen", async () => {
  const login = fakeLogin();
  login.push(
    { type: "open", url: "https://claude.ai/oauth/authorize?x=1" },
    {
      type: "choose",
      message: "Which organization?",
      options: [
        { id: "org-1", label: "Personal" },
        { id: "org-2", label: "Work" },
      ],
    },
  );
  const outcome = runLogin("anthropic", { kind: "browser" }, () => login);

  await asked("anthropic", "choice");

  expect(opened).toEqual(["https://claude.ai/oauth/authorize?x=1"]);
  expect(login.answers).toEqual([]);
  expect(loginAttempt("anthropic")?.asked).toMatchObject({
    kind: "choice",
    message: "Which organization?",
    options: [
      { id: "org-1", label: "Personal" },
      { id: "org-2", label: "Work" },
    ],
  });

  await answerLogin("anthropic", "org-2");

  expect(login.answers).toEqual(["org-2"]);
  expect(loginAttempt("anthropic")?.asked).toBeUndefined();

  login.push({ type: "failed", message: "The code expired." });
  await expect(outcome).rejects.toThrow("The code expired.");
});

test("a choice that arrives while the last answer is on its way stays to be answered", async () => {
  const login = fakeLogin();
  const sent = Promise.withResolvers<void>();
  const slow: Login = {
    ...login,
    answer: async (value) => {
      await login.answer(value);
      login.push({ type: "choose", options: [{ id: "plan-pro", label: "Pro" }] });
      await sent.promise;
    },
  };
  login.push({ type: "choose", options: [{ id: "google", label: "Google account" }] });
  const outcome = runLogin("antigravity", { kind: "browser" }, () => slow);

  await asked("antigravity", "choice");
  const first = answerLogin("antigravity", "google");

  await vi.waitFor(() =>
    expect(loginAttempt("antigravity")?.asked).toMatchObject({
      kind: "choice",
      options: [{ id: "plan-pro", label: "Pro" }],
    }),
  );
  sent.resolve();
  await first;

  expect(loginAttempt("antigravity")?.asked).toMatchObject({
    kind: "choice",
    options: [{ id: "plan-pro", label: "Pro" }],
  });
  expect(login.answers).toEqual(["google"]);

  login.push({ type: "done" });
  await expect(outcome).resolves.toEqual({ kind: "connected" });
});

test("a paste step that no page asks for waits for what the user types", async () => {
  const login = fakeLogin();
  login.push({ type: "paste", message: "Paste your OpenCode key", secret: true });
  const outcome = runLogin("opencode-acp", { kind: "browser", method: "opencode" }, () => login);

  await asked("opencode-acp", "prompt");

  expect(login.answers).toEqual([]);
  expect(loginAttempt("opencode-acp")?.asked).toMatchObject({
    kind: "prompt",
    message: "Paste your OpenCode key",
    secret: true,
  });

  await answerLogin("opencode-acp", "key-1");

  expect(login.answers).toEqual(["key-1"]);
  expect(loginAttempt("opencode-acp")?.asked).toBeUndefined();

  login.push({ type: "done" });
  await expect(outcome).resolves.toEqual({ kind: "connected" });
});

test("a paste step after opening a browser keeps the link and preserves message, placeholder, and secret", async () => {
  const login = fakeLogin();
  login.push(
    { type: "open", url: "https://accounts.google.com/o/oauth2/auth" },
    {
      type: "paste",
      message: "Paste the Google sign-in code:",
      placeholder: "4/0A...",
      secret: true,
    },
  );
  const outcome = runLogin("antigravity", { kind: "browser" }, () => login);

  await vi.waitFor(() => expect(loginAttempt("antigravity")?.browser?.acceptsCode).toBe(true));

  expect(loginAttempt("antigravity")?.asked).toBeUndefined();
  expect(loginAttempt("antigravity")?.browser).toEqual({
    url: "https://accounts.google.com/o/oauth2/auth",
    acceptsCode: true,
    message: "Paste the Google sign-in code:",
    placeholder: "4/0A...",
    secret: true,
  });

  await answerLogin("antigravity", "4/0A123");
  expect(login.answers).toEqual(["4/0A123"]);

  login.push({ type: "done" });
  await expect(outcome).resolves.toEqual({ kind: "connected" });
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

test("a sign-in followed again after a lost connection keeps its page, and answers a key once", async () => {
  const login = fakeLogin();
  const page: ModelsStep = { type: "open", url: "https://claude.ai/oauth/authorize?x=1" };
  login.push(page, page, { type: "done" });
  await runLogin("anthropic", { kind: "browser" }, () => login);
  expect(opened).toEqual(["https://claude.ai/oauth/authorize?x=1"]);

  const paste: ModelsStep = { type: "paste", secret: true };
  const keyed = fakeLogin();
  keyed.push(
    paste,
    paste,
    { type: "waiting", message: "The key wasn't checked." },
    { type: "done" },
  );
  await expect(runLogin("openai", { kind: "api_key", key: "sk-1" }, () => keyed)).resolves.toEqual({
    kind: "connected",
    note: "The key wasn't checked.",
  });
  expect(keyed.answers).toEqual(["sk-1"]);
});
