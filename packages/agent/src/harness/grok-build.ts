import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ModelsAccount, ModelsLimits, ModelsModel } from "@nyte-ai/sdk/server";
import { RpcError } from "../agents/rpc-process.ts";
import { readGrokBuildLimits } from "../plan-limits.ts";
import type { SignIn } from "../providers/provider.ts";
import { errorMessage, nonEmpty, num, parseJson, record, records } from "../read.ts";
import type { Json } from "../read.ts";
import { RunFailure } from "../run-failure.ts";
import { sdkInstall } from "./grok-build-install.ts";
import { toModel } from "./grok-build-models.ts";
import { openGrokSession } from "./grok-build-session.ts";
import { grokWorkers } from "./grok-build-workers.ts";
import type { GrokWorker } from "./grok-build-workers.ts";
import type { Harness, HarnessDetectionResult } from "./harness.ts";
import { readFileText } from "./harness.ts";

/** Where Grok Build keeps its on-demand SDK, sign-in and session state, and the environment used to install it. */
export interface GrokBuildOptions {
  /** Where Grok Build lives in Nyte's home: its copy of `@cursor/sdk`, its sign-in and its sessions. */
  readonly folder: string;
  /** The environment npm is found and run in, to install and update that copy. */
  readonly env: NodeJS.ProcessEnv;
}

type Credential =
  | { readonly kind: "env"; readonly key: string }
  | { readonly kind: "stored"; readonly key: string; readonly email?: string }
  | { readonly kind: "expired" }
  | { readonly kind: "none" };

type CatalogRead =
  | { readonly kind: "read"; readonly models: readonly Json[]; readonly user: Json | undefined }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "plan"; readonly message: string }
  | { readonly kind: "failed"; readonly message: string };

type Answer =
  | { readonly kind: "ok"; readonly body: Json }
  | {
      readonly kind: "refused";
      readonly status: number;
      readonly code?: string;
      readonly message: string;
    }
  | { readonly kind: "failed"; readonly message: string };

const SIGNED_OUT =
  "Grok Build isn't signed in. Choose Sign in with Grok Build in the models settings, or set CURSOR_API_KEY, then refresh the models.";
const EXPIRED = "Grok Build's sign-in has expired. Sign in again in the models settings.";
const PLAN_REQUIRED =
  "Grok Build needs a paid plan to run in Nyte. Upgrade the account, or sign in with another one.";
const ENV_KEY =
  "Grok Build uses CURSOR_API_KEY from the server's environment. Remove it there to sign in another way or to sign out.";
const LOGIN_TIMEOUT_MS = 5 * 60_000;
const API = "https://api2.cursor.sh";

/**
 * Grok Build, run through `@cursor/sdk` in a worker process of its own. Nyte installs the SDK in
 * `folder` the first time it is needed, and lists the models over Grok Build's public routes
 * without it.
 */
export function grokBuild(options: GrokBuildOptions): Harness {
  const { folder, env } = options;
  const authFile = path.join(folder, "auth.json");
  const install = sdkInstall(path.join(folder, "sdk"), env);
  const workers = grokWorkers(path.join(folder, "state"));
  let catalog: ReadonlyMap<string, Json> = new Map();
  let logins = 0;

  const withWorker = async <Result>(
    running: NodeJS.ProcessEnv,
    signal: AbortSignal,
    work: (worker: GrokWorker) => Promise<Result>,
  ): Promise<Result> => {
    const worker = await workers.acquire((await install.ensure(signal)).folder, running);

    try {
      return await work(worker);
    } finally {
      await worker.release();
    }
  };

  const login = async (worker: GrokWorker, request: SignIn): Promise<void> => {
    const id = ++logins;
    const cancel = (): void =>
      void worker.call("cancel_login", { login: id }).catch(() => undefined);
    const unlisten = worker.listen("login", id, (params) => {
      const url = nonEmpty(params["url"]);

      if (url !== undefined) {
        request.show({ type: "open", url, message: "Open this page and sign in to Grok Build." });
      }
    });

    request.signal.addEventListener("abort", cancel, { once: true });
    try {
      await worker.call(
        "login",
        { login: id, authFile, apiKeyName: "Nyte" },
        { signal: request.signal, timeoutMs: LOGIN_TIMEOUT_MS },
      );
    } catch (error) {
      if (request.signal.aborted) throw error;
      cancel();
      throw new Error(loginFailure(error), { cause: error });
    } finally {
      unlisten();
      request.signal.removeEventListener("abort", cancel);
    }
  };

  return {
    id: "grok-build",
    name: "Grok Build",
    heedsTrust: true,
    copy: install.copy,
    signInMethods: [
      { method: "agent", name: "Sign in with Grok Build" },
      { method: "api_key", name: "API key" },
    ],

    async detect({ env: running, signal }): Promise<HarnessDetectionResult> {
      const credential = readCredential(running, authFile);

      if (credential.kind === "none") return { kind: "signed_out", unavailableReason: SIGNED_OUT };
      if (credential.kind === "expired") return { kind: "signed_out", unavailableReason: EXPIRED };
      const read = await readCatalog(credential.key, running, signal);

      switch (read.kind) {
        case "refused":
          return credential.kind === "env"
            ? {
                unavailableReason:
                  "Grok Build refused CURSOR_API_KEY. Check the key, then refresh the models.",
                kind: "problem",
              }
            : {
                unavailableReason:
                  "Grok Build refused the sign-in. Sign in again in the models settings.",
                kind: "signed_out",
              };
        case "plan":
          return { kind: "plan_required", unavailableReason: PLAN_REQUIRED };
        case "failed":
          return {
            unavailableReason: `Grok Build's models couldn't be read: ${read.message}`,
            kind: "problem",
          };
        case "read": {
          const offered = read.models.flatMap((raw): (readonly [ModelsModel, Json])[] => {
            const model = toModel(raw);

            return model === undefined ? [] : [[model, raw]];
          });

          if (offered.length === 0) {
            return {
              unavailableReason: "Grok Build lists no models for this account.",
              kind: "problem",
            };
          }
          catalog = new Map(offered.map(([model, raw]) => [model.id, raw]));

          return {
            kind: "ready",
            models: offered.map(([model]) => model),
            accounts: [account(credential, read.user)],
            limits: await readLimits(credential.key, running, signal),
          };
        }
      }
    },

    async limits({ env: running, signal }): Promise<ModelsLimits | undefined> {
      const credential = readCredential(running, authFile);

      return credential.kind === "none" || credential.kind === "expired"
        ? undefined
        : readLimits(credential.key, running, signal);
    },

    async open(session) {
      const credential = readCredential(session.env, authFile);

      if (credential.kind === "none" || credential.kind === "expired") {
        throw new RunFailure("auth", credential.kind === "none" ? SIGNED_OUT : EXPIRED);
      }
      const worker = await workers.acquire(
        (await install.ensure(session.signal)).folder,
        session.env,
      );

      try {
        return await openGrokSession({
          worker,
          apiKey: credential.key,
          catalog: (model) => catalog.get(model),
          session,
        });
      } catch (error) {
        await worker.release();
        throw error;
      }
    },

    async signIn(request, running) {
      if (readCredential(running, authFile).kind === "env") throw new Error(ENV_KEY);
      if (request.method === "api_key") {
        await signInWithKey(authFile, request, running);

        return;
      }
      if (install.installed() === undefined) {
        request.show({
          type: "waiting",
          message: "Installing Grok Build first, which takes a minute or so.",
        });
      }
      await withWorker(running, request.signal, (worker) => login(worker, request));
    },

    async signOut(running, signal) {
      if (readCredential(running, authFile).kind === "env") throw new Error(ENV_KEY);
      if (install.installed() === undefined) {
        rmSync(authFile, { force: true });

        return;
      }
      await withWorker(running, signal, (worker) =>
        worker.call("logout", { authFile }, { signal }),
      );
    },
  };
}

function readCredential(env: NodeJS.ProcessEnv, authFile: string): Credential {
  const key = env["CURSOR_API_KEY"]?.trim();

  if (key !== undefined && key !== "") return { kind: "env", key };
  const stored = parseJson(readFileText(authFile) ?? "");
  const storedKey = nonEmpty(stored?.["apiKey"]);
  const expiresAt = num(stored?.["apiKeyExpiresAtMs"]);
  const email = nonEmpty(stored?.["email"]);

  if (stored?.["version"] !== 1 || storedKey === undefined) return { kind: "none" };
  if (expiresAt !== undefined && expiresAt <= Date.now()) return { kind: "expired" };

  return { kind: "stored", key: storedKey, ...(email === undefined ? {} : { email }) };
}

async function signInWithKey(
  authFile: string,
  request: SignIn,
  running: NodeJS.ProcessEnv,
): Promise<void> {
  const key = (
    await request.ask({
      type: "paste",
      message: "Paste your Grok Build API key.",
      placeholder: "grok_…",
      secret: true,
    })
  ).trim();

  if (key === "") throw new Error("No key was pasted.");
  const read = await readCatalog(key, running, request.signal);

  if (read.kind === "refused") {
    throw new Error(
      "Grok Build refused that key, so it wasn't saved. Check it and paste it again.",
    );
  }
  if (read.kind === "plan") throw new Error(PLAN_REQUIRED);
  if (read.kind === "failed") {
    request.show({
      type: "waiting",
      message: `Grok Build couldn't be reached, so the key wasn't checked: ${read.message}`,
    });
  }
  saveApiKey(authFile, key);
}

function saveApiKey(authFile: string, key: string): void {
  const pending = `${authFile}.${process.pid}.tmp`;

  mkdirSync(path.dirname(authFile), { recursive: true, mode: 0o700 });
  writeFileSync(
    pending,
    `${JSON.stringify({ version: 1, backendUrl: API, apiKey: key, createdAtMs: Date.now() })}\n`,
    { mode: 0o600 },
  );
  renameSync(pending, authFile);
}

function account(
  credential: Extract<Credential, { readonly key: string }>,
  user: Json | undefined,
): ModelsAccount {
  const email =
    nonEmpty(user?.["userEmail"]) ?? (credential.kind === "stored" ? credential.email : undefined);
  const keyName = nonEmpty(user?.["apiKeyName"]);

  return {
    id: credential.kind === "env" ? "CURSOR_API_KEY" : "signed-in",
    label: email ?? (keyName === undefined ? "API key" : `API key ${keyName}`),
    method: credential.kind === "env" ? "api_key" : "agent",
    active: true,
  };
}

function loginFailure(error: unknown): string {
  const message = error instanceof RpcError ? error.reason : errorMessage(error);

  if (message.includes("Login succeeded, but creating an SDK API key failed")) {
    return "Grok Build signed you in but couldn't make an API key: the team's settings may restrict them. Ask a team admin, or use an API key.";
  }
  if (message.includes("Login failed or timed out")) {
    return "Grok Build's sign-in failed or timed out. Check that this computer reaches Grok Build, then sign in again.";
  }

  return `Grok Build couldn't sign in: ${message}`;
}

const BACKEND = "https://api.cursor.com";
const CATALOG_TIMEOUT_MS = 15_000;

async function readCatalog(
  key: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<CatalogRead> {
  const backend = (env["CURSOR_BACKEND_URL"]?.trim() || BACKEND).replace(/\/$/u, "");
  const init = { headers: { authorization: `Bearer ${key}` } };
  const [user, models] = await Promise.all([
    ask(`${backend}/v1/me`, init, signal, CATALOG_TIMEOUT_MS),
    ask(`${backend}/v1/models`, init, signal, CATALOG_TIMEOUT_MS),
  ]);

  for (const answer of [models, user]) {
    if (answer.kind === "failed") return answer;
    if (answer.kind !== "refused") continue;
    if (answer.status === 401) return { kind: "refused", message: answer.message };
    if (answer.code === "plan_required") return { kind: "plan", message: answer.message };
    // WARNING: a team can hide who owns a key while its models stay readable.
    if (answer !== user || answer.status !== 403) {
      return { kind: "failed", message: answer.message };
    }
  }

  return {
    kind: "read",
    models: models.kind === "ok" ? records(models.body["items"]) : [],
    user: user.kind === "ok" ? user.body : undefined,
  };
}

const USAGE_TIMEOUT_MS = 10_000;

async function readLimits(
  key: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<ModelsLimits | undefined> {
  const api = (env["CURSOR_API_ENDPOINT"]?.trim() || API).replace(/\/$/u, "");
  const post = (url: string, token: string) =>
    ask(
      url,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "connect-protocol-version": "1",
          "x-cursor-client-type": "cli",
        },
        body: "{}",
      },
      signal,
      USAGE_TIMEOUT_MS,
    );
  const token =
    env["CURSOR_AUTH_TOKEN"]?.trim() ||
    (await post(`${api}/auth/exchange_user_api_key`, key).then((answer) =>
      answer.kind === "ok" ? nonEmpty(answer.body["accessToken"]) : undefined,
    ));

  if (token === undefined) return undefined;
  const usage = await post(`${api}/aiserver.v1.DashboardService/GetCurrentPeriodUsage`, token);

  return usage.kind === "ok" ? readGrokBuildLimits(usage.body) : undefined;
}

async function ask(
  url: string,
  init: RequestInit,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<Answer> {
  try {
    const response = await fetch(url, {
      ...init,
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    });
    const body: unknown = await response.json().catch(() => undefined);

    if (response.ok) return { kind: "ok", body: record(body) ?? {} };
    const told = record(record(body)?.["error"]) ?? record(body);
    const code = nonEmpty(told?.["code"]);

    return {
      kind: "refused",
      status: response.status,
      ...(code === undefined ? {} : { code }),
      message:
        nonEmpty(told?.["message"]) ?? `${new URL(url).pathname} answered ${response.status}.`,
    };
  } catch (error) {
    return { kind: "failed", message: errorMessage(error) };
  }
}
