import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsStep, StoreOption } from "@nyte-ai/sdk/server";
import { useSyncExternalStore } from "react";
import { openExternal } from "../lib/open-external.ts";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

interface DeviceCode {
  readonly userCode: string;
  readonly verificationUri: string;
  readonly instructions?: string;
}

/** One sign-in the server runs under an ID this window made: its steps, and how to answer or end it. */
export interface Login {
  readonly steps: (signal: AbortSignal) => AsyncIterable<ModelsStep>;
  readonly answer: (value: string) => Promise<void>;
  readonly cancel: () => Promise<void>;
}

function beginLogin(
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

type BrowserSignIn =
  | { readonly url: string; readonly acceptsCode: false }
  | {
      readonly url: string;
      readonly acceptsCode: true;
      readonly message: string | undefined;
      readonly placeholder: string | undefined;
      readonly secret: boolean;
    };

type LoginAsked =
  | {
      readonly kind: "choice";
      readonly step: number;
      readonly message: string | undefined;
      readonly options: readonly StoreOption[];
    }
  | {
      readonly kind: "prompt";
      readonly step: number;
      readonly message: string | undefined;
      readonly placeholder: string | undefined;
      readonly secret: boolean;
    };

export interface LoginAttemptView {
  readonly attempt: string;
  readonly method: "browser" | "api_key";
  readonly deviceCode: DeviceCode | undefined;
  readonly browser: BrowserSignIn | undefined;
  readonly asked: LoginAsked | undefined;
  readonly cancelling: boolean;
}

type LoginOutcome = { readonly kind: "connected" } | { readonly kind: "cancelled" };

interface Running {
  readonly view: LoginAttemptView;
  readonly answer: (value: string) => Promise<void>;
  readonly cancel: () => void;
}

let activeLogins: ReadonlyMap<string, Running> = new Map();

const listeners = new Set<() => void>();

function setLogin(loginKey: string, running: Running | undefined): void {
  const next = new Map(activeLogins);

  if (running === undefined) next.delete(loginKey);
  else next.set(loginKey, running);
  activeLogins = next;

  for (const listener of listeners) listener();
}

function updateView(
  loginKey: string,
  attemptId: string,
  update: (current: LoginAttemptView) => LoginAttemptView,
): void {
  const current = activeLogins.get(loginKey);

  if (current?.view.attempt !== attemptId) return;
  const nextView = update(current.view);

  if (nextView !== current.view) setLogin(loginKey, { ...current, view: nextView });
}

function reduceLoginStep(
  view: LoginAttemptView,
  step: ModelsStep,
  stepIndex: number,
): LoginAttemptView {
  switch (step.type) {
    case "open":
      if (step.url === undefined) return view;

      if (step.code === undefined) {
        return {
          ...view,
          asked: undefined,
          browser: { url: step.url, acceptsCode: false },
        };
      }

      return {
        ...view,
        asked: undefined,
        deviceCode: {
          userCode: step.code,
          verificationUri: step.url,
          instructions: step.message,
        },
      };
    case "paste":
      if (view.browser === undefined) {
        return {
          ...view,
          asked: {
            kind: "prompt",
            step: stepIndex,
            message: step.message,
            placeholder: step.placeholder,
            secret: step.secret === true,
          },
        };
      }

      return {
        ...view,
        asked: undefined,
        browser: {
          url: view.browser.url,
          acceptsCode: true,
          message: step.message,
          placeholder: step.placeholder,
          secret: step.secret === true,
        },
      };
    case "choose":
      return {
        ...view,
        asked: {
          kind: "choice",
          step: stepIndex,
          message: step.message,
          options: step.options ?? [],
        },
      };
    case "waiting":
      return { ...view, asked: undefined };
    case "done":
    case "failed":
      return view;
    default: {
      const exhaustive: never = step.type;

      return exhaustive;
    }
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
  loginKey: string,
  method: LoginMethod,
  begin: () => Login,
): Promise<LoginOutcome> {
  activeLogins.get(loginKey)?.cancel();
  const attemptId = crypto.randomUUID();
  const login = begin();
  const streamAbort = new AbortController();
  const steps = login.steps(streamAbort.signal)[Symbol.asyncIterator]();
  const cancelled = Promise.withResolvers<"cancelled">();

  setLogin(loginKey, {
    view: {
      attempt: attemptId,
      method: method.kind,
      deviceCode: undefined,
      browser: undefined,
      asked: undefined,
      cancelling: false,
    },
    answer: async (value) => {
      const pendingAsked = activeLogins.get(loginKey)?.view.asked;

      await login.answer(value);
      if (pendingAsked !== undefined && activeLogins.get(loginKey)?.view.asked === pendingAsked) {
        updateView(loginKey, attemptId, (current) => ({ ...current, asked: undefined }));
      }
    },
    cancel: () => {
      updateView(loginKey, attemptId, (current) => ({ ...current, cancelling: true }));
      cancelled.resolve("cancelled");
      streamAbort.abort();
      void login.cancel().catch(() => undefined);
    },
  });

  try {
    for (let stepIndex = 0; ; stepIndex += 1) {
      const next = await Promise.race([steps.next(), cancelled.promise]);

      if (next === "cancelled" || next.done === true) return { kind: "cancelled" };
      const step = next.value;

      if (step.type === "done") return { kind: "connected" };
      if (step.type === "failed") throw new Error(step.message ?? "The sign-in didn't finish.");

      if (step.type === "paste" && method.kind === "api_key") {
        await login.answer(method.key);
        continue;
      }

      updateView(loginKey, attemptId, (current) => reduceLoginStep(current, step, stepIndex));

      if (step.type === "open" && step.url !== undefined && step.code === undefined) {
        openExternal(step.url, "Couldn't open the sign-in page. Use Open Sign-In Page instead.");
      }
    }
  } finally {
    streamAbort.abort();
    if (activeLogins.get(loginKey)?.view.attempt === attemptId) setLogin(loginKey, undefined);
  }
}

export function cancelLogin(loginKey: string): void {
  activeLogins.get(loginKey)?.cancel();
}

/** Answers what the sign-in asks now: the code or text to paste, or the ID of the option chosen. */
export function answerLogin(loginKey: string, value: string): Promise<void> {
  const running = activeLogins.get(loginKey);

  return running === undefined ? Promise.resolve() : running.answer(value);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

/** The sign-in running under `loginKey` as its row shows it, or nothing when none is running. */
export function loginAttempt(loginKey: string): LoginAttemptView | undefined {
  return activeLogins.get(loginKey)?.view;
}

export function useLoginAttempt(loginKey: string): LoginAttemptView | undefined {
  const read = (): LoginAttemptView | undefined => loginAttempt(loginKey);

  return useSyncExternalStore(subscribe, read, read);
}
