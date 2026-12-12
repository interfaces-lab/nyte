import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsStep } from "@nyte-ai/sdk/server";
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

interface LoginAttemptView {
  readonly attempt: string;
  readonly method: "browser" | "api_key";
  readonly deviceCode: DeviceCode | undefined;
  readonly browser: BrowserSignIn | undefined;
  readonly cancelling: boolean;
}

type LoginOutcome = { readonly kind: "connected" } | { readonly kind: "cancelled" };

interface Running {
  readonly view: LoginAttemptView;
  readonly answer: (code: string) => Promise<void>;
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

type LoginMethod =
  | { readonly kind: "browser" }
  | { readonly kind: "api_key"; readonly key: string };

export function startLogin(
  connection: Connection,
  provider: string,
  method: LoginMethod,
): Promise<LoginOutcome> {
  return runLogin(provider, method, () =>
    beginLogin(connection, {
      provider,
      method: method.kind === "browser" ? "oauth" : "api_key",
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
      cancelling: false,
    },
    answer: (code) => login.answer(code),
    cancel: () => {
      patch(key, attempt, { cancelling: true });
      cancelled.resolve("cancelled");
      following.abort();
      void login.cancel().catch(() => undefined);
    },
  });

  try {
    for (;;) {
      const next = await Promise.race([steps.next(), cancelled.promise]);

      if (next === "cancelled" || next.done === true) return { kind: "cancelled" };
      const step = next.value;

      switch (step.type) {
        case "open":
          if (step.url === undefined) break;

          if (step.code === undefined) {
            patch(key, attempt, { browser: { url: step.url, acceptsCode: false } });
            openExternal(
              step.url,
              "Couldn't open the sign-in page. Use Open Sign-In Page instead.",
            );
          } else {
            patch(key, attempt, {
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

            if (browser !== undefined) {
              patch(key, attempt, { browser: { ...browser, acceptsCode: true } });
            }
          }

          break;
        case "choose":
          if (step.options?.[0] !== undefined) await login.answer(step.options[0].id);

          break;
        case "waiting":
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

export function answerLogin(key: string, code: string): Promise<void> {
  const running = attempts.get(key);

  return running === undefined ? Promise.resolve() : running.answer(code);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

export function useLoginAttempt(key: string): LoginAttemptView | undefined {
  const read = (): LoginAttemptView | undefined => attempts.get(key)?.view;

  return useSyncExternalStore(subscribe, read, read);
}
