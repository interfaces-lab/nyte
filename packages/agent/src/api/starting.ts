import type { Model } from "./types.ts";

/**
 * The models a provider is asked to start with, best first. A provider that lists one under a
 * maker, as `anthropic/claude-opus-5-5`, offers it too.
 */
export const STARTING_MODELS: readonly string[] = [
  "claude-opus-5-5",
  "claude-sonnet-5-5",
  "gpt-6.3-astra",
  "gpt-6.2-astra",
  "gpt-6.2-sol",
  "grok-4.7",
];

/**
 * `models` with the one their provider starts with first, because the server answers a chat that
 * names no model with the first model a provider lists. It is the first of `STARTING_MODELS` the
 * provider offers, and without one the first model that isn't deprecated or in beta.
 */
export function startingFirst(models: readonly Model[]): Model[] {
  const start =
    STARTING_MODELS.flatMap((wanted) =>
      models.filter((model) => model.id === wanted || model.id.endsWith(`/${wanted}`)),
    )[0] ?? models.find((model) => model.status === undefined);

  return start === undefined ? [...models] : [start, ...models.filter((model) => model !== start)];
}
