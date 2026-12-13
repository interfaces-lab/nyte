import { once } from "node:events";
import { getSupportedThinkingLevels } from "@nyte-ai/ai";
import type { AuthEvent, AuthPrompt, AuthType, Models } from "@nyte-ai/ai";
import type { ModelCost, ModelCostRates } from "@nyte-ai/ai/types";
import type {
  ModelsCost,
  ModelsProvider,
  ModelsStep,
  Server,
  ServiceHandlers,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { ANTIGRAVITY_PROVIDER_ID } from "./acp/antigravity-auth.ts";
import type { AntigravityAuthController } from "./acp/antigravity-auth.ts";
import { SCRIPTED_PROVIDER } from "./scripted.ts";

export interface AccountsOptions {
  readonly antigravity?: AntigravityAuthController;
}

export function accountsService(
  models: Models,
  options?: AccountsOptions,
): ServiceHandlers<"models"> {
  const antigravity = options?.antigravity;
  const waiting = new Map<string, (value: string) => void>();

  const publish = async (server: Server, signal: AbortSignal): Promise<Record<string, never>> => {
    await publishProviders(server, models, antigravity, signal);

    return {};
  };

  const awaitAnswer = (id: string, signal: AbortSignal): Promise<string> => {
    const answered = Promise.withResolvers<string>();
    const withdrawn = (): void => answered.reject(signal.reason);

    waiting.set(id, answered.resolve);
    signal.addEventListener("abort", withdrawn, { once: true });

    return answered.promise.finally(() => {
      waiting.delete(id);
      signal.removeEventListener("abort", withdrawn);
    });
  };

  return {
    async "models.refresh"(_params, { server, signal }) {
      const [refreshed] = await Promise.all([
        models.refresh({ signal }),
        antigravity?.refresh(signal).catch(() => undefined),
      ]);

      if (refreshed.error !== undefined) throw refreshed.error;

      return publish(server, signal);
    },

    async "accounts.select"({ provider, account }, { server, signal }) {
      if (provider !== ANTIGRAVITY_PROVIDER_ID) {
        await models.selectAccount(provider, account, { signal });
      }

      return publish(server, signal);
    },

    async "accounts.rename"({ provider, account, label }, { server, signal }) {
      if (provider !== ANTIGRAVITY_PROVIDER_ID) {
        await models.renameAccount(provider, account, label, { signal });
      }

      return publish(server, signal);
    },

    async "accounts.remove"({ provider, account }, { server, signal }) {
      if (provider === ANTIGRAVITY_PROVIDER_ID && antigravity !== undefined) {
        await antigravity.logout(signal);
      } else {
        await models.selectAccount(provider, account, { signal });
        await models.logout(provider, { signal });
      }

      return publish(server, signal);
    },

    async "accounts.login"(request, { server, signal, emit }) {
      if (request.provider === ANTIGRAVITY_PROVIDER_ID && antigravity !== undefined) {
        await antigravity.login({
          signal,
          show: emit,
          prompt(step) {
            emit(step);

            return awaitAnswer(request.id, signal);
          },
        });
      } else {
        await models.login(
          request.provider,
          request.method === "oauth" ? "oauth" : ("api_key" satisfies AuthType),
          {
            signal,
            browser: request.browser === "host" ? "host" : "elsewhere",
            notify: (event) => emit(noticeStep(event)),
            prompt(prompt) {
              emit(promptStep(prompt));

              return awaitAnswer(
                request.id,
                prompt.signal === undefined ? signal : AbortSignal.any([signal, prompt.signal]),
              );
            },
          },
          request.label,
        );
      }

      return publish(server, signal);
    },

    async "accounts.answer"({ id, value }) {
      const answer = waiting.get(id);

      if (answer === undefined) throw new Error("The sign-in isn't waiting for an answer.");
      answer(value);

      return {};
    },
  };
}

export async function publishAccounts(
  server: Server,
  models: Models,
  signal: AbortSignal,
  whenAccountsChange?: (publish: () => void) => () => void,
  options?: AccountsOptions,
): Promise<void> {
  const publish = (): Promise<void> =>
    publishProviders(server, models, options?.antigravity, signal);

  await publish();

  const stopListening = whenAccountsChange?.(() => void publish().catch(() => undefined));

  try {
    if (!signal.aborted) await once(signal, "abort");
  } finally {
    stopListening?.();
  }
}

async function publishProviders(
  server: Server,
  models: Models,
  antigravity: AntigravityAuthController | undefined,
  signal: AbortSignal,
): Promise<void> {
  const providers = await describeProviders(models, antigravity, signal);

  await server.call("engine.publish", { providers }, { signal });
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
      // A row with no wire format has no engine here unless it is the scripted provider of a test.
      models
        .getProviders()
        .filter((row) => row.api !== undefined || row.id === SCRIPTED_PROVIDER.id)
        .map(async (row): Promise<ModelsProvider> => {
          const flow = row.signIn.flatMap((method) =>
            method.method === "oauth" ? [models.getSignIn(method.flow)] : [],
          )[0];
          const subscribed = accounts.some(
            (account) =>
              account.providerId === row.id && account.active && account.type === "oauth",
          );
          const read = subscribed
            ? await models.fetchAccountLimits(row.id).catch(() => undefined)
            : undefined;
          const limits = read?.kind === "ready" ? read.limits : undefined;

          return {
            id: row.id,
            name: row.name,
            kind: row.api === undefined ? undefined : "api",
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
              modes: model.variant === undefined ? model.modes : undefined,
              variant: model.variant,
              steer: row.api === undefined ? undefined : true,
              cost: modelCost(model.cost),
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

function modelCost(cost: ModelCost): ModelsCost | undefined {
  if (!cost.input && !cost.output && !cost.cacheRead && !cost.cacheWrite && !cost.tiers?.length) {
    return undefined;
  }

  const rates = ({ input, output, cacheRead, cacheWrite }: ModelCostRates) => ({
    input,
    output,
    cache_read: cacheRead,
    cache_write: cacheWrite,
  });

  return {
    ...rates(cost),
    tiers: cost.tiers?.map((tier) => ({
      ...rates(tier),
      input_tokens_above: tier.inputTokensAbove,
    })),
  };
}
