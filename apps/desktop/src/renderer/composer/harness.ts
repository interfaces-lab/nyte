import type {
  ChatsToolKind,
  ModelsProvider,
  ModelsView,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { Type } from "typebox";
import { persisted } from "../lib/persisted.ts";

/** Who answers a new chat: Nyte reading only, Nyte with every tool, or a harness by its provider. */
export type Answerer =
  | { readonly kind: "chat" }
  | { readonly kind: "code" }
  | { readonly kind: "harness"; readonly provider: ModelsProvider };

/**
 * The tool kinds a Chat may use: the ones that only read, as a side chat has them. It reads files,
 * the folder's context and AGENTS.md, and changes nothing. Code leaves `tools` out for every kind.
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

/** The harnesses pinned to the row above the new chat's composer, by provider. */
export const pinnedHarnesses = persisted(
  "nyte:pinned-harnesses:v1",
  Type.Array(Type.String()),
  NO_PINS,
);

function baseModels(provider: ModelsProvider): ModelsProvider["models"] {
  return provider.models.filter((model) => model.variant === undefined);
}

/**
 * The harnesses this host has: providers that run their own agent, are signed in and offer a
 * model. The engine detects them when it starts, so one that isn't installed is never listed.
 */
export function harnesses(view: ModelsView | undefined): readonly ModelsProvider[] {
  return (view?.providers ?? []).filter(
    (provider) => provider.agent === true && provider.configured && baseModels(provider).length > 0,
  );
}

/** The harness whose model `model` is, if it is one. */
export function findHarness(
  view: ModelsView | undefined,
  model: StoreModel | undefined,
): ModelsProvider | undefined {
  return harnesses(view).find((provider) => provider.id === model?.provider);
}

/** The model a harness starts with: its first, at its own thinking level. */
export function harnessModel(provider: ModelsProvider): ModelChoice | undefined {
  const first = baseModels(provider)[0];

  if (first === undefined) return undefined;

  return {
    model: { provider: provider.id, id: first.id },
    thinking: first.default_thinking ?? "off",
  };
}

/** The model Chat and Code start with: the server's default unless that is a harness's. */
export function nyteModel(view: ModelsView | undefined): ModelChoice | undefined {
  if (view === undefined) return undefined;
  const fallback = view.default.model;

  if (fallback !== undefined && findHarness(view, fallback) === undefined) {
    return { model: fallback, thinking: view.default.thinking ?? "off" };
  }

  const provider = view.providers.find(
    (entry) => entry.agent !== true && entry.configured && baseModels(entry).length > 0,
  );

  return provider === undefined ? undefined : harnessModel(provider);
}

/** The models the composer's model menu offers for `answerer`: the harness's, or Nyte's own. */
export function modelsFor(view: ModelsView, answerer: Answerer): ModelsView {
  return {
    ...view,
    providers: view.providers.filter((provider) =>
      answerer.kind === "harness" ? provider.id === answerer.provider.id : provider.agent !== true,
    ),
  };
}
