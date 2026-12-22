import type {
  ChatsToolKind,
  ModelsProvider,
  ModelsView,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { findModel, runsOwnLoop } from "@nyte-ai/sdk/view";

/**
 * Who answers a new chat: Nyte reading only, Nyte with every tool, a harness on this computer, or
 * an agent reached over ACP. A harness and an ACP agent run their own loop with their own tools.
 */
export type Answerer =
  | { readonly kind: "chat" }
  | { readonly kind: "code" }
  | { readonly kind: "harness"; readonly provider: ModelsProvider }
  | { readonly kind: "acp"; readonly provider: ModelsProvider };

/**
 * The tool kinds a Chat may use: the ones that only read, as a side chat has them. It reads files,
 * the folder's context and AGENTS.md, and changes nothing. Code leaves `tools` out for every kind.
 * Only Chat sends them: a harness or an ACP agent has its own tools and can't be held to these.
 */
export const READING_TOOLS: readonly ChatsToolKind[] = [
  "read",
  "list",
  "search",
  "fetch",
  "render",
  "delegate",
  "script",
];

export interface ModelChoice {
  readonly model: StoreModel;
  readonly thinking?: StoreThinking;
}

function hasSelectableModel(provider: ModelsProvider): boolean {
  return provider.configured && provider.models.length > 0;
}

/**
 * The harnesses and ACP agents this host can use now: installed harnesses and signed-in ACP agents
 * that have at least one model to offer.
 */
export function readyAgents(view: ModelsView | undefined): readonly ModelsProvider[] {
  return (view?.providers ?? []).filter(
    (provider) => runsOwnLoop(provider.kind) && hasSelectableModel(provider),
  );
}

/**
 * The harness or ACP agent whose model `model` is, as the answerer it makes, while it is switched
 * on. A model of Nyte's own has none: Chat or Code answers with it.
 */
export function providerAnswerer(
  view: ModelsView | undefined,
  model: StoreModel | undefined,
): Extract<Answerer, { readonly provider: ModelsProvider }> | undefined {
  const provider = view?.providers.find((entry) => entry.id === model?.provider);

  return provider !== undefined &&
    runsOwnLoop(provider.kind) &&
    !view?.disabled.includes(provider.id)
    ? { kind: provider.kind, provider }
    : undefined;
}

/** Whether `model` is a harness's or an ACP agent's, switched on or off. */
export function runsOwnModel(view: ModelsView | undefined, model: StoreModel | undefined): boolean {
  return runsOwnLoop(view?.providers.find((entry) => entry.id === model?.provider)?.kind);
}

/**
 * The model a provider starts with: `last`, the one last used with it, while it still offers that,
 * else its first, at its own thinking level.
 */
export function providerModel(
  provider: ModelsProvider,
  last: ModelChoice | undefined,
): ModelChoice | undefined {
  if (findModel({ providers: [provider] }, last?.model) !== undefined) return last;
  const first = provider.models[0];

  if (first === undefined) return undefined;

  return {
    model: { provider: provider.id, id: first.id },
    thinking: first.default_thinking ?? "off",
  };
}

/**
 * The model Chat and Code start with: the server's default unless a harness or an ACP agent
 * answers with it, then `last`, the model Nyte last answered with, while a provider signed in
 * offers it, and then the first model of an API provider that is signed in.
 */
export function nyteModel(
  view: ModelsView | undefined,
  last?: ModelChoice,
): ModelChoice | undefined {
  if (view === undefined) return undefined;
  const fallback = view.default.model;

  if (fallback !== undefined && !runsOwnModel(view, fallback)) {
    return { model: fallback, thinking: view.default.thinking ?? "off" };
  }

  const signedIn = view.providers.filter(
    (entry) => entry.kind === "api" && hasSelectableModel(entry),
  );
  const provider = signedIn.find((entry) => entry.id === last?.model.provider) ?? signedIn[0];

  return provider === undefined ? undefined : providerModel(provider, last);
}

/**
 * The models the composer's model menu offers for `answerer`: the harness's or the ACP agent's
 * own, or Nyte's own for Chat and Code. A provider with no kind, as a test engine publishes, counts
 * as Nyte's own.
 */
export function modelsFor(view: ModelsView, answerer: Answerer): ModelsView {
  return {
    ...view,
    providers: view.providers.filter((provider) =>
      answerer.kind === "chat" || answerer.kind === "code"
        ? !runsOwnLoop(provider.kind)
        : provider.id === answerer.provider.id,
    ),
  };
}
