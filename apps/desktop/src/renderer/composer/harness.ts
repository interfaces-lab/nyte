import type {
  ChatsToolKind,
  ModelsProvider,
  ModelsView,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { findModel, runsOwnLoop } from "@nyte-ai/sdk/view";

export type Answerer =
  | { readonly kind: "chat" }
  | { readonly kind: "code" }
  | { readonly kind: "harness"; readonly provider: ModelsProvider }
  | { readonly kind: "acp"; readonly provider: ModelsProvider };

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

export function readyAgents(view: ModelsView | undefined): readonly ModelsProvider[] {
  return (view?.providers ?? []).filter(
    (provider) => runsOwnLoop(provider.kind) && hasSelectableModel(provider),
  );
}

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

export function runsOwnModel(view: ModelsView | undefined, model: StoreModel | undefined): boolean {
  return runsOwnLoop(view?.providers.find((entry) => entry.id === model?.provider)?.kind);
}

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
