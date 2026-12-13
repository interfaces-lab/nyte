import type {
  ChatsToolKind,
  ModelsProvider,
  ModelsView,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { runsOwnLoop } from "@nyte-ai/sdk/view";
import { Type } from "typebox";
import { persisted } from "../lib/persisted.ts";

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
  readonly thinking: StoreThinking;
}

const NO_PINS: readonly string[] = [];

/** The harnesses and ACP agents pinned to the row above the new chat's composer, by provider. */
export const pinnedAnswerers = persisted(
  "nyte:pinned-harnesses:v1",
  Type.Array(Type.String()),
  NO_PINS,
);

function baseModels(provider: ModelsProvider): ModelsProvider["models"] {
  return provider.models.filter((model) => model.variant === undefined);
}

function ready(provider: ModelsProvider): boolean {
  return provider.configured && baseModels(provider).length > 0;
}

/**
 * The harnesses this host has: agents on this computer that Nyte drives through their SDK. The
 * engine lists one only when it is installed, and it signs in inside the agent itself.
 */
export function harnesses(view: ModelsView | undefined): readonly ModelsProvider[] {
  return (view?.providers ?? []).filter(
    (provider) => provider.kind === "harness" && ready(provider),
  );
}

/**
 * The ACP agents this host can use now: CLI agents reached over the Agent Client Protocol that are
 * installed and signed in. One that still needs a sign-in offers no model, so it waits in Settings.
 */
export function acpAgents(view: ModelsView | undefined): readonly ModelsProvider[] {
  return (view?.providers ?? []).filter((provider) => provider.kind === "acp" && ready(provider));
}

/**
 * The harness or ACP agent whose model `model` is, as the answerer it makes. A model of Nyte's own
 * has none: Chat or Code answers with it.
 */
export function providerAnswerer(
  view: ModelsView | undefined,
  model: StoreModel | undefined,
): Extract<Answerer, { readonly provider: ModelsProvider }> | undefined {
  const provider = view?.providers.find((entry) => entry.id === model?.provider);

  return provider !== undefined && runsOwnLoop(provider.kind)
    ? { kind: provider.kind, provider }
    : undefined;
}

/** The model a provider starts with: its first, at its own thinking level. */
export function firstModel(provider: ModelsProvider): ModelChoice | undefined {
  const first = baseModels(provider)[0];

  if (first === undefined) return undefined;

  return {
    model: { provider: provider.id, id: first.id },
    thinking: first.default_thinking ?? "off",
  };
}

/**
 * The model Chat and Code start with: the server's default unless a harness or an ACP agent
 * answers with it, and then the first model of an API provider that is signed in.
 */
export function nyteModel(view: ModelsView | undefined): ModelChoice | undefined {
  if (view === undefined) return undefined;
  const fallback = view.default.model;

  if (fallback !== undefined && providerAnswerer(view, fallback) === undefined) {
    return { model: fallback, thinking: view.default.thinking ?? "off" };
  }

  const provider = view.providers.find((entry) => entry.kind === "api" && ready(entry));

  return provider === undefined ? undefined : firstModel(provider);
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
