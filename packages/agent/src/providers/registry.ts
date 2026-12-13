import type {
  ModelsProblem,
  ModelsProvider,
  ModelsStep,
  Params,
  Server,
  ServiceHandlers,
} from "@nyte-ai/sdk/server";
import type { Engine } from "../manager.ts";
import type { Kind, Listed, ProviderEngine, SignIn } from "./provider.ts";

export interface ProvidersOptions {
  /** One engine for each kind it offers. */
  readonly engines: readonly ProviderEngine[];
  /**
   * The scripted engine and its provider, for a test only: it is no kind, so the provider is
   * published without one.
   */
  readonly scripted?: { readonly provider: Listed; readonly engine: Engine };
  /** Takes one line about an engine that failed. Lines go to stderr without it. */
  readonly log?: (line: string) => void;
}

/** What `engine.publish` takes. */
export type Published = Params<"engine.publish">;

/** The provider layer: every engine's providers as one list, and each provider's engine. */
export interface Providers {
  /** The engines a run is handed to, for `runManager`: a provider's turns go to its own engine. */
  readonly engines: readonly Engine[];
  /** What the server asks about models and accounts, each sent to the provider's engine. */
  readonly service: ServiceHandlers<"models">;
  /** What would be published now: no ID twice, and every provider with its engine's kind. */
  published(): Published;
  /** Has every engine look again. Rejects with the first failure, after all have looked. */
  refresh(signal: AbortSignal): Promise<void>;
  /** Publishes now and again whenever an engine's list changes, until `signal` aborts. */
  publish(server: Server, signal: AbortSignal): Promise<void>;
  close(): Promise<void>;
}

const ASKED_IN: readonly Kind[] = ["harness", "acp", "api"];

export function createProviders(options: ProvidersOptions): Providers {
  const log = options.log ?? ((line: string) => console.error(line));
  const engines = options.engines.toSorted(
    (left, right) => ASKED_IN.indexOf(left.kind) - ASKED_IN.indexOf(right.kind),
  );
  const kinds = new Set(engines.map((engine) => engine.kind));

  if (kinds.size !== engines.length) throw new Error("Two engines were given for one kind.");

  const waiting = new Map<string, (value: string) => void>();
  const scripted = options.scripted;

  const findOwner = (provider: string): ProviderEngine | undefined =>
    engines.find((engine) => engine.owns(provider));

  const owner = (provider: string): ProviderEngine => {
    const engine = findOwner(provider);

    if (engine === undefined) throw new Error(`No engine has a provider ${provider}.`);

    return engine;
  };

  const published = (): Published => {
    const kindOf = new Map<string, Kind | "scripted">();
    const providers: ModelsProvider[] = [];
    const problems: ModelsProblem[] = [];

    if (scripted !== undefined) {
      kindOf.set(scripted.provider.id, "scripted");
      providers.push({ ...scripted.provider });
    }

    for (const engine of engines) {
      const listing = engine.list();

      problems.push(...listing.problems);

      for (const provider of listing.providers) {
        const taken = kindOf.get(provider.id);

        if (taken !== undefined) {
          problems.push({
            provider: provider.id,
            message: `The ${engine.kind} provider ${provider.id} was left out: ${taken === engine.kind ? "it is listed twice" : `a ${taken} provider has that ID`}. A provider ID belongs to one kind.`,
          });

          continue;
        }

        kindOf.set(provider.id, engine.kind);
        providers.push({ ...provider, kind: engine.kind });
      }
    }

    return problems.length === 0 ? { providers } : { providers, problems };
  };

  const send = async (server: Server, signal: AbortSignal): Promise<Record<string, never>> => {
    await server.call("engine.publish", published(), { signal });

    return {};
  };

  const refresh = async (signal: AbortSignal): Promise<void> => {
    const looked = await Promise.allSettled(engines.map((engine) => engine.refresh(signal)));
    const failed = looked.find((result) => result.status === "rejected");

    if (failed !== undefined) throw failed.reason;
  };

  const awaitAnswer = (id: string, signal: AbortSignal): Promise<string> => {
    const answered = Promise.withResolvers<string>();
    const withdrawn = (): void => answered.reject(signal.reason);

    waiting.set(id, answered.resolve);
    signal.addEventListener("abort", withdrawn, { once: true });

    return answered.promise.finally(() => {
      if (waiting.get(id) === answered.resolve) waiting.delete(id);
      signal.removeEventListener("abort", withdrawn);
    });
  };

  const keepsItsOwn = (engine: ProviderEngine, provider: string): Error =>
    new Error(
      `${provider} keeps its own accounts${engine.kind === "api" ? "" : ": sign in or out inside the agent itself"}.`,
    );

  const toManager = (engine: ProviderEngine): Engine => ({
    name: engine.name,
    answers: (model) => findOwner(model.provider) === engine,
    run: (turn, signal) => engine.run(turn, signal),
  });

  return {
    engines: [
      ...(scripted === undefined ? [] : [scripted.engine]),
      ...engines.map((engine) => toManager(engine)),
    ],

    published,
    refresh,

    async publish(server, signal) {
      let changed = Promise.withResolvers<void>();
      const wake = (): void => changed.resolve();
      const stops = engines.map((engine) => engine.watch(wake));
      const aborted = Promise.withResolvers<void>();
      const abort = (): void => aborted.resolve();

      signal.addEventListener("abort", abort, { once: true });

      try {
        while (!signal.aborted) {
          changed = Promise.withResolvers<void>();

          await send(server, signal).catch((error: unknown) => {
            if (!signal.aborted) {
              log(
                `couldn't publish the providers: ${error instanceof Error ? error.message : String(error)}`,
              );
            }
          });
          await Promise.race([changed.promise, aborted.promise]);
        }
      } finally {
        signal.removeEventListener("abort", abort);
        for (const stop of stops) stop();
      }
    },

    async close() {
      await Promise.allSettled(engines.map((engine) => engine.close()));
    },

    service: {
      async "models.refresh"(_params, { server, signal }) {
        try {
          await refresh(signal);
        } finally {
          await send(server, signal);
        }

        return {};
      },

      async "accounts.select"({ provider, account }, { server, signal }) {
        const engine = owner(provider);

        if (engine.selectAccount === undefined) throw keepsItsOwn(engine, provider);
        await engine.selectAccount({ provider, account }, signal);

        return send(server, signal);
      },

      async "accounts.rename"({ provider, account, label }, { server, signal }) {
        const engine = owner(provider);

        if (engine.renameAccount === undefined) throw keepsItsOwn(engine, provider);
        await engine.renameAccount({ provider, account }, label, signal);

        return send(server, signal);
      },

      async "accounts.remove"({ provider, account }, { server, signal }) {
        const engine = owner(provider);

        if (engine.removeAccount === undefined) throw keepsItsOwn(engine, provider);
        await engine.removeAccount({ provider, account }, signal);

        return send(server, signal);
      },

      async "accounts.login"(request, { server, signal, emit }) {
        const engine = owner(request.provider);

        if (engine.signIn === undefined) throw keepsItsOwn(engine, request.provider);

        const signIn: SignIn = {
          provider: request.provider,
          method: request.method,
          label: request.label,
          browser: request.browser === "host" ? "host" : "elsewhere",
          signal,
          show: (step: ModelsStep) => emit(step),
          ask(step: ModelsStep) {
            emit(step);

            return awaitAnswer(request.id, signal);
          },
        };

        await engine.signIn(signIn);

        return send(server, signal);
      },

      async "accounts.answer"({ id, value }) {
        const answer = waiting.get(id);

        if (answer === undefined) throw new Error("The sign-in isn't waiting for an answer.");
        waiting.delete(id);
        answer(value);

        return {};
      },
    },
  };
}
