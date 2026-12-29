import type {
  ModelsProblem,
  ModelsProvider,
  ModelsStep,
  Params,
  Server,
  ServiceHandlers,
} from "@nyte-ai/sdk/server";
import type { Engine } from "../manager.ts";
import { errorMessage, untilAborted } from "../read.ts";
import type { Kind, Listed, ProviderEngine } from "./provider.ts";

export interface ProvidersOptions {
  readonly engines: readonly ProviderEngine[];
  readonly scripted?: { readonly provider: Listed; readonly engine: Engine };
  readonly log?: (line: string) => void;
}

type Published = Params<"engine.publish">;

export interface Providers {
  readonly engines: readonly Engine[];
  readonly service: ServiceHandlers<"models">;
  published(): Published;
  look(engine: ProviderEngine, signal: AbortSignal): Promise<void>;
  refresh(signal: AbortSignal): Promise<void>;
  publish(server: Server, signal: AbortSignal): Promise<void>;
  close(): Promise<void>;
}

const ENGINE_KIND_PRIORITY: readonly Kind[] = ["harness", "acp", "api"];

export function createProviders(options: ProvidersOptions): Providers {
  const log = options.log ?? ((line: string) => console.error(line));
  const engines = options.engines.toSorted(
    (left, right) =>
      ENGINE_KIND_PRIORITY.indexOf(left.kind) - ENGINE_KIND_PRIORITY.indexOf(right.kind),
  );
  const pendingSignInAnswers = new Map<string, (value: string) => void>();
  const pendingInitialRefresh = new Set<ProviderEngine>();
  const { scripted } = options;
  let notifyChange = (): void => {};

  const findOwner = (providerId: string): ProviderEngine | undefined =>
    engines.find((engine) => engine.owns(providerId));

  const requireApiEngine = (): ProviderEngine => {
    const engine = engines.find((candidate) => candidate.kind === "api");

    if (engine === undefined) throw new Error("No engine runs API providers.");

    return engine;
  };

  const requireOwner = (providerId: string): ProviderEngine => {
    const engine = findOwner(providerId);

    if (engine === undefined) throw new Error(`No engine has a provider ${providerId}.`);

    return engine;
  };

  const published = (): Published => {
    const seenProviderKinds = new Map<string, Kind | "scripted">();
    const providers: ModelsProvider[] = [];
    const problems: ModelsProblem[] = [];

    if (scripted !== undefined) {
      seenProviderKinds.set(scripted.provider.id, "scripted");
      providers.push({ ...scripted.provider });
    }

    for (const engine of engines) {
      const listing = engine.list();

      problems.push(...listing.problems);

      for (const provider of listing.providers) {
        const existingKind = seenProviderKinds.get(provider.id);

        if (existingKind !== undefined) {
          problems.push({
            provider: provider.id,
            message: `The ${engine.kind} provider ${provider.id} was left out: ${existingKind === engine.kind ? "it is listed twice" : `a ${existingKind} provider has that ID`}. A provider ID belongs to one kind.`,
          });
          continue;
        }

        seenProviderKinds.set(provider.id, engine.kind);
        providers.push({ ...provider, kind: engine.kind });
      }
    }

    const pending = [...new Set([...pendingInitialRefresh].map((engine) => engine.kind))];

    return {
      providers,
      ...(problems.length === 0 ? {} : { problems }),
      ...(pending.length === 0 ? {} : { pending }),
    };
  };

  const publishCatalog = async (server: Server, signal: AbortSignal): Promise<void> => {
    await server.call("engine.publish", published(), { signal });
  };

  const askEveryEngine = async (ask: (engine: ProviderEngine) => Promise<void>): Promise<void> => {
    const results = await Promise.allSettled(engines.map(ask));
    const firstRejection = results.find((result) => result.status === "rejected");

    if (firstRejection !== undefined) throw firstRejection.reason;
  };

  const refresh = (signal: AbortSignal): Promise<void> =>
    askEveryEngine((engine) => engine.refresh(signal));

  const waitForSignInAnswer = (requestId: string, signal: AbortSignal): Promise<string> => {
    signal.throwIfAborted();
    const answerDeferred = Promise.withResolvers<string>();

    pendingSignInAnswers.set(requestId, answerDeferred.resolve);

    return untilAborted(answerDeferred.promise, signal).finally(() => {
      if (pendingSignInAnswers.get(requestId) === answerDeferred.resolve) {
        pendingSignInAnswers.delete(requestId);
      }
    });
  };

  const runAccountAction = async (
    providerId: string,
    server: Server,
    signal: AbortSignal,
    action: (engine: ProviderEngine) => Promise<void> | undefined,
  ): Promise<Record<string, never>> => {
    const engine = requireOwner(providerId);
    const actionPromise = action(engine);

    if (actionPromise === undefined) {
      throw new Error(
        `${providerId} keeps its own accounts${engine.kind === "api" ? "" : ": sign in or out inside the agent itself"}.`,
      );
    }

    await actionPromise;
    await publishCatalog(server, signal);

    return {};
  };

  return {
    engines: [
      ...(scripted === undefined ? [] : [scripted.engine]),
      ...engines.map((engine): Engine => ({
        name: engine.name,
        answers: (model) => findOwner(model.provider) === engine,
        run: (turn, signal) => engine.run(turn, signal),
      })),
    ],

    published,
    refresh,

    async look(engine, signal) {
      pendingInitialRefresh.add(engine);

      try {
        await engine.refresh(signal);
      } finally {
        pendingInitialRefresh.delete(engine);
        notifyChange();
      }
    },

    async publish(server, signal) {
      const unsubscribes = engines.map((engine) => engine.watch(() => notifyChange()));

      try {
        while (!signal.aborted) {
          const nextChange = Promise.withResolvers<void>();

          notifyChange = nextChange.resolve;

          await publishCatalog(server, signal).catch((error: unknown) => {
            if (!signal.aborted) log(`couldn't publish the providers: ${errorMessage(error)}`);
          });

          await untilAborted(nextChange.promise, signal).catch(() => undefined);
        }
      } finally {
        notifyChange = (): void => {};
        for (const unsubscribe of unsubscribes) unsubscribe();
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
          await publishCatalog(server, signal).catch(() => undefined);
        }

        return {};
      },

      async "models.refresh_limits"(_params, { server, signal }) {
        try {
          await askEveryEngine((engine) => engine.refreshLimits(signal));
        } finally {
          await publishCatalog(server, signal).catch(() => undefined);
        }

        return {};
      },

      "models.update_agent": async ({ provider }) => ({
        version: await requireOwner(provider).update?.(provider),
      }),

      "accounts.select": ({ provider, account }, { server, signal }) =>
        runAccountAction(provider, server, signal, (engine) =>
          engine.selectAccount?.({ provider, account }, signal),
        ),

      "accounts.rename": ({ provider, account, label }, { server, signal }) =>
        runAccountAction(provider, server, signal, (engine) =>
          engine.renameAccount?.({ provider, account }, label, signal),
        ),

      "accounts.remove": ({ provider, account }, { server, signal }) =>
        runAccountAction(provider, server, signal, (engine) =>
          engine.removeAccount?.({ provider, account }, signal),
        ),

      "accounts.login": (request, { server, signal, emit }) =>
        runAccountAction(request.provider, server, signal, (engine) =>
          engine.signIn?.({
            provider: request.provider,
            method: request.method,
            label: request.label,
            browser: request.browser === "host" ? "host" : "elsewhere",
            signal,
            show: (step: ModelsStep) => emit(step),
            ask(step: ModelsStep) {
              emit(step);

              return waitForSignInAnswer(request.id, signal);
            },
          }),
        ),

      "models.offered": ({ provider }) => {
        const engine = requireOwner(provider);

        if (engine.offered === undefined) {
          throw new Error(
            `${provider} lists its models itself once it is installed and signed in.`,
          );
        }

        return Promise.resolve({ models: [...engine.offered(provider)] });
      },

      async "models.probe"(request, { signal }) {
        const engine =
          request.provider === undefined ? requireApiEngine() : requireOwner(request.provider);

        if (engine.probe === undefined) {
          throw new Error(`${engine.name} has no list of models to scan.`);
        }

        return { models: [...(await engine.probe(request, signal))] };
      },

      async "models.add_provider"(request, { server, signal }) {
        const added = await requireApiEngine().addProvider?.(request, signal);

        if (added === undefined) throw new Error("No engine adds providers.");
        await publishCatalog(server, signal);

        return added;
      },

      async "accounts.answer"({ id, value }) {
        const resolveAnswer = pendingSignInAnswers.get(id);

        if (resolveAnswer === undefined) {
          throw new Error("The sign-in isn't waiting for an answer.");
        }
        pendingSignInAnswers.delete(id);
        resolveAnswer(value);

        return {};
      },
    },
  };
}
