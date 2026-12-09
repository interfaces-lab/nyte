import { getSupportedThinkingLevels } from "@nyte-ai/ai";
import type { AuthEvent, AuthPrompt, AuthType, Models } from "@nyte-ai/ai";
import type {
  ModelsProvider,
  ModelsRequest,
  ModelsStep,
  Server,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { ANTIGRAVITY_PROVIDER_ID } from "./acp/antigravity-auth.ts";
import type { AntigravityAuthController } from "./acp/antigravity-auth.ts";

export interface ServeAccountsOptions {
  readonly antigravity?: AntigravityAuthController;
}

interface SignIn {
  readonly stopping: AbortController;
  answerWaitingStep?: (value: string) => void;
}

/**
 * Does what the owner asks about models and accounts, for as long as the connection lasts: holds
 * `engine.serve` open, answers each request it brings, and publishes the providers, their models
 * and their accounts after connecting and after anything that changes them. A sign-in's prompts
 * and notices go out as steps, and what the owner answers comes back as a request of its own.
 * `whenAccountsChange` takes what to call when something else changed an account, such as a run
 * that learned a subscription's limits, and returns what stops it calling. Resolves when the
 * connection or the signal ends it.
 */
export async function serveAccounts(
  server: Server,
  models: Models,
  signal: AbortSignal,
  whenAccountsChange?: (publish: () => void) => () => void,
  options?: ServeAccountsOptions,
): Promise<void> {
  const signIns = new Map<string, SignIn>();
  const antigravity = options?.antigravity;

  const publish = async (): Promise<void> => {
    const providers = await describeProviders(models, antigravity, signal);
    await server.call("engine.publish", { providers }, { signal });
  };

  const signIn = async (request: ModelsRequest): Promise<void> => {
    const going: SignIn = { stopping: new AbortController() };
    const aborting = AbortSignal.any([signal, going.stopping.signal]);

    // WARNING: the server takes a connection's calls in any order, so each step waits for the one before it.
    let shown = Promise.resolve();

    const show = (step: ModelsStep): void => {
      shown = shown.then(async () => {
        await server
          .call("engine.step", { id: request.id, step }, { signal })
          .catch(() => undefined);
      });
    };

    signIns.set(request.id, going);

    try {
      if (request.provider === ANTIGRAVITY_PROVIDER_ID && antigravity !== undefined) {
        await antigravity.login({
          signal: aborting,
          show,
          prompt(step) {
            const answered = Promise.withResolvers<string>();
            const withdrawn = (): void => answered.reject(aborting.reason);

            going.answerWaitingStep = answered.resolve;
            aborting.addEventListener("abort", withdrawn, { once: true });
            show(step);

            return answered.promise.finally(() => {
              going.answerWaitingStep = undefined;
            });
          },
        });
      } else {
        await models.login(
          request.provider ?? "",
          request.method === "oauth" ? "oauth" : ("api_key" satisfies AuthType),
          {
            signal: aborting,
            browser: request.browser === "host" ? "host" : "elsewhere",
            notify: (event) => show(noticeStep(event)),
            prompt(prompt) {
              const answered = Promise.withResolvers<string>();
              const withdrawn = (): void =>
                answered.reject(prompt.signal?.reason ?? aborting.reason);

              going.answerWaitingStep = answered.resolve;
              prompt.signal?.addEventListener("abort", withdrawn, { once: true });
              aborting.addEventListener("abort", withdrawn, { once: true });
              show(promptStep(prompt));

              return answered.promise.finally(() => {
                going.answerWaitingStep = undefined;
              });
            },
          },
          request.label,
        );
      }
    } finally {
      signIns.delete(request.id);
      await shown;
    }
  };

  const act = async (request: ModelsRequest): Promise<void> => {
    const provider = request.provider ?? "";
    const account = request.account ?? "";

    switch (request.action) {
      case "models.refresh": {
        const [refreshed] = await Promise.all([
          models.refresh({ signal }),
          antigravity?.refresh(signal).catch(() => undefined),
        ]);

        if (refreshed.error !== undefined) throw refreshed.error;

        return publish();
      }
      case "accounts.select":
        if (provider !== ANTIGRAVITY_PROVIDER_ID) {
          await models.selectAccount(provider, account, { signal });
        }

        return publish();
      case "accounts.rename":
        if (provider !== ANTIGRAVITY_PROVIDER_ID) {
          await models.renameAccount(provider, account, request.label ?? "", { signal });
        }

        return publish();
      case "accounts.remove":
        if (provider === ANTIGRAVITY_PROVIDER_ID && antigravity !== undefined) {
          await antigravity.logout(signal);
        } else {
          await models.selectAccount(provider, account, { signal });
          await models.logout(provider, { signal });
        }

        return publish();
      case "accounts.login":
        await signIn(request);

        return publish();
      case "accounts.answer": {
        const waiting = signIns.get(request.login ?? "")?.answerWaitingStep;

        if (waiting === undefined) throw new Error("The sign-in isn't waiting for an answer.");

        return waiting(request.value ?? "");
      }
      case "accounts.cancel":
        return signIns
          .get(request.login ?? "")
          ?.stopping.abort(new Error("The sign-in was canceled."));
      default:
        throw new Error(`This engine doesn't know the request ${String(request.action)}.`);
    }
  };

  await publish();

  const stopListening = whenAccountsChange?.(() => void publish().catch(() => undefined));

  try {
    await answerRequests();
  } finally {
    stopListening?.();
  }

  async function answerRequests(): Promise<void> {
    for await (const request of server.watch("engine.serve", {}, { signal })) {
      void act(request)
        .then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error)),
        )
        .then((error) => server.call("engine.reply", { id: request.id, error }, { signal }))
        .catch(() => undefined);
    }
  }
}

function noticeStep(event: AuthEvent): ModelsStep {
  switch (event.type) {
    case "auth_url":
      return { type: "open", url: event.url, message: event.instructions };
    case "device_code":
      return {
        type: "open",
        url: event.verificationUri,
        code: event.userCode,
        message: event.instructions,
      };
    case "info":
    case "progress":
      return { type: "waiting", message: event.message };
    default:
      return { type: "waiting" };
  }
}

function promptStep(prompt: AuthPrompt): ModelsStep {
  if (prompt.type === "select") {
    const options = prompt.options.map(({ id, label }) => ({ id, label }));

    return { type: "choose", message: prompt.message, options };
  }

  return {
    type: "paste",
    message: prompt.message,
    placeholder: prompt.placeholder,
    secret: prompt.type === "secret" ? true : undefined,
  };
}

async function describeProviders(
  models: Models,
  antigravity?: AntigravityAuthController,
  signal?: AbortSignal,
): Promise<ModelsProvider[]> {
  const accounts = await models.listAccounts();
  const [described, agyProvider] = await Promise.all([
    Promise.all(
      models.getProviders().map(async (row): Promise<ModelsProvider> => {
        const flow = row.signIn.flatMap((method) =>
          method.method === "oauth" ? [models.getSignIn(method.flow)] : [],
        )[0];
        const subscribed = accounts.some(
          (account) => account.providerId === row.id && account.active && account.type === "oauth",
        );
        const read = subscribed
          ? await models.fetchAccountLimits(row.id).catch(() => undefined)
          : undefined;
        const limits = read?.kind === "ready" ? read.limits : undefined;

        return {
          id: row.id,
          name: row.name,
          agent: row.api === undefined ? true : undefined,
          configured: row.signIn.length === 0 || (await models.checkAuth(row.id)) !== undefined,
          sign_in: row.signIn.map((method) =>
            method.method === "oauth"
              ? {
                  method: "oauth",
                  name: flow?.name ?? row.name,
                  subscription: flow?.isSubscription === true ? true : undefined,
                }
              : { method: "api_key", name: "API key" },
          ),
          accounts: accounts
            .filter((account) => account.providerId === row.id)
            .map(({ id, label, type, active }) => ({
              id,
              label,
              method: type,
              active: active ? true : undefined,
            })),
          limits:
            limits === undefined
              ? undefined
              : {
                  plan: limits.plan,
                  observed_at: limits.observedAt,
                  windows: limits.windows.map((window) => ({
                    id: window.id,
                    label: window.label,
                    used_percent: window.usedPercent,
                    resets_at: window.resetsAt,
                    window_minutes: window.windowMinutes,
                  })),
                },
          models: models.getModels(row.id).map((model) => ({
            id: model.id,
            name: model.name,
            context_window: model.contextWindow,
            max_tokens: model.maxTokens,
            images: model.input.includes("image") ? true : undefined,
            thinking: model.reasoning
              ? getSupportedThinkingLevels(model).map((level): StoreThinking => level)
              : undefined,
            status: model.status,
          })),
        };
      }),
    ),
    antigravity?.describe(signal).catch(() => undefined),
  ]);

  if (agyProvider !== undefined && !described.some((p) => p.id === agyProvider.id)) {
    described.push(agyProvider);
  }

  return described;
}
