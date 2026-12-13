import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsStep, StoreOption } from "@nyte-ai/sdk/server";
import { useSyncExternalStore } from "react";
import { openExternal } from "../lib/open-external.ts";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export interface DeviceCode {
  readonly userCode: string;
  readonly verificationUri: string;
  readonly expiresInSeconds?: number;
  readonly instructions?: string;
}

/** One sign-in the server runs under an ID this window made: its steps, and how to answer or end it. */
export interface Login {
  readonly steps: (signal: AbortSignal) => AsyncIterable<ModelsStep>;
  readonly answer: (value: string) => Promise<void>;
  readonly cancel: () => Promise<void>;
}

/**
 * Starts `accounts.login`. The sign-in belongs to the ID, not to the call: ending the call leaves
 * it running on the server, so `cancel` ends it with `accounts.cancel`.
 */
export function beginLogin(
  connection: Connection,
  input: { readonly provider: string; readonly method: string; readonly browser: string },
): Login {
  const id = `login_${crypto.randomUUID()}`;

  return {
    steps: (signal) => connection.watch("accounts.login", { id, ...input }, { signal }),
    answer: async (value) => {
      await connection.call("accounts.answer", { id, value });
    },
    cancel: async () => {
      await connection.call("accounts.cancel", { id });
    },
  };
}

/** Starts `mcp.login` for an MCP server, which follows and ends the same way as `accounts.login`. */
export function beginMcpLogin(connection: Connection, name: string): Login {
  const id = `login_${crypto.randomUUID()}`;
  const browser = LOOPBACK.has(window.location.hostname) ? "host" : "elsewhere";

  return {
    steps: (signal) => connection.watch("mcp.login", { id, name, browser }, { signal }),
    answer: async (value) => {
      await connection.call("mcp.answer", { id, value });
    },
    cancel: async () => {
      await connection.call("mcp.cancel", { id });
    },
  };
}

export interface BrowserSignIn {
  readonly url: string;
  readonly acceptsCode: boolean;
}

/** A `choose` step: the sign-in waits until the user picks one of `options`. */
export interface LoginChoice {
  /** Which of the sign-in's steps asked, which tells a second question from the first. */
  readonly step: number;
  readonly message: string | undefined;
  readonly options: readonly StoreOption[];
}

/** A `paste` step that no sign-in page asks for: the sign-in waits for what the user types. */
export interface LoginPrompt {
  readonly step: number;
  readonly message: string | undefined;
  readonly placeholder: string | undefined;
  readonly secret: boolean;
}

interface LoginAttemptView {
  readonly attempt: string;
  readonly method: "browser" | "api_key";
  readonly deviceCode: DeviceCode | undefined;
  readonly browser: BrowserSignIn | undefined;
  readonly choice: LoginChoice | undefined;
  readonly prompt: LoginPrompt | undefined;
  readonly cancelling: boolean;
}

const NOTHING_ASKED = { choice: undefined, prompt: undefined } as const;

type LoginOutcome = { readonly kind: "connected" } | { readonly kind: "cancelled" };

interface Running {
  readonly view: LoginAttemptView;
  readonly answer: (value: string) => Promise<void>;
  readonly cancel: () => void;
}

let attempts: ReadonlyMap<string, Running> = new Map();

const listeners = new Set<() => void>();

function set(key: string, running: Running | undefined): void {
  const next = new Map(attempts);

  if (running === undefined) next.delete(key);
  else next.set(key, running);
  attempts = next;

  for (const listener of listeners) listener();
}

function patch(key: string, attempt: string, change: Partial<LoginAttemptView>): void {
  const current = attempts.get(key);

  if (current?.view.attempt === attempt) {
    set(key, { ...current, view: { ...current.view, ...change } });
  }
}

/**
 * How to sign in: with a key the user already typed, or by following the server's steps. `method`
 * names which of the provider's `sign_in` methods to follow when it isn't `oauth`.
 */
export type LoginMethod =
  | { readonly kind: "browser"; readonly method?: string }
  | { readonly kind: "api_key"; readonly key: string };

export function startLogin(
  connection: Connection,
  provider: string,
  method: LoginMethod,
): Promise<LoginOutcome> {
  return runLogin(provider, method, () =>
    beginLogin(connection, {
      provider,
      method: method.kind === "browser" ? (method.method ?? "oauth") : "api_key",
      browser: LOOPBACK.has(window.location.hostname) ? "host" : "elsewhere",
    }),
  );
}

export async function runLogin(
  key: string,
  method: LoginMethod,
  begin: () => Login,
): Promise<LoginOutcome> {
  attempts.get(key)?.cancel();
  const attempt = crypto.randomUUID();
  const login = begin();
  const following = new AbortController();
  const steps = login.steps(following.signal)[Symbol.asyncIterator]();
  const cancelled = Promise.withResolvers<"cancelled">();

  set(key, {
    view: {
      attempt,
      method: method.kind,
      deviceCode: undefined,
      browser: undefined,
      ...NOTHING_ASKED,
      cancelling: false,
    },
    answer: async (value) => {
      const asked = attempts.get(key)?.view;

      await login.answer(value);
      const current = attempts.get(key)?.view;

      if (asked === undefined || current === undefined) return;
      if (asked.choice === undefined && asked.prompt === undefined) return;

      if (current.choice === asked.choice && current.prompt === asked.prompt) {
        patch(key, attempt, NOTHING_ASKED);
      }
    },
    cancel: () => {
      patch(key, attempt, { cancelling: true });
      cancelled.resolve("cancelled");
      following.abort();
      void login.cancel().catch(() => undefined);
    },
  });

  try {
    for (let ordinal = 0; ; ordinal += 1) {
      const next = await Promise.race([steps.next(), cancelled.promise]);

      if (next === "cancelled" || next.done === true) return { kind: "cancelled" };
      const step = next.value;

      switch (step.type) {
        case "open":
          if (step.url === undefined) break;

          if (step.code === undefined) {
            patch(key, attempt, {
              ...NOTHING_ASKED,
              browser: { url: step.url, acceptsCode: false },
            });
            openExternal(
              step.url,
              "Couldn't open the sign-in page. Use Open Sign-In Page instead.",
            );
          } else {
            patch(key, attempt, {
              ...NOTHING_ASKED,
              deviceCode: {
                userCode: step.code,
                verificationUri: step.url,
                instructions: step.message,
              },
            });
          }

          break;
        case "paste":
          if (method.kind === "api_key") await login.answer(method.key);
          else {
            const browser = attempts.get(key)?.view.browser;

            patch(
              key,
              attempt,
              browser === undefined
                ? {
                    choice: undefined,
                    prompt: {
                      step: ordinal,
                      message: step.message,
                      placeholder: step.placeholder,
                      secret: step.secret === true,
                    },
                  }
                : { ...NOTHING_ASKED, browser: { ...browser, acceptsCode: true } },
            );
          }

          break;
        case "choose":
          patch(key, attempt, {
            choice: { step: ordinal, message: step.message, options: step.options ?? [] },
            prompt: undefined,
          });

          break;
        case "waiting":
          patch(key, attempt, NOTHING_ASKED);

          break;
        case "done":
          return { kind: "connected" };
        case "failed":
          throw new Error(step.message ?? "The sign-in didn't finish.");
        default: {
          const exhaustive: never = step.type;

          return exhaustive;
        }
      }
    }
  } finally {
    following.abort();
    if (attempts.get(key)?.view.attempt === attempt) set(key, undefined);
  }
}

export function cancelLogin(key: string): void {
  attempts.get(key)?.cancel();
}

/** Answers what the sign-in asks now: the code or text to paste, or the ID of the option chosen. */
export function answerLogin(key: string, value: string): Promise<void> {
  const running = attempts.get(key);

  return running === undefined ? Promise.resolve() : running.answer(value);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

/** The sign-in running under `key` as its row shows it, or nothing when none is running. */
export function loginAttempt(key: string): LoginAttemptView | undefined {
  return attempts.get(key)?.view;
}

export function useLoginAttempt(key: string): LoginAttemptView | undefined {
  const read = (): LoginAttemptView | undefined => loginAttempt(key);

  return useSyncExternalStore(subscribe, read, read);
}
