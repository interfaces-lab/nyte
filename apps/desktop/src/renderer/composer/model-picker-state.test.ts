import { expect, test } from "vitest";
import type { StoreModel as ModelRef, StoreThinking as Thinking } from "@nyte-ai/sdk/server";
import type { DesktopModelOption } from "./model-catalog.ts";
import type { ModelInfo } from "./model-modes.ts";
import { sessionModel } from "./model-picker-state.ts";
import type { SessionModel } from "./model-picker-state.ts";

function option(
  id: string,
  change: Partial<DesktopModelOption> = {},
  variants: ModelInfo["variants"] = [],
): DesktopModelOption {
  return {
    key: `test/${id}`,
    provider: "test",
    agent: false,
    id,
    name: id,
    contextWindow: 1000,
    thinkingLevels: ["off", "high"],
    defaultThinking: "off",
    info: { ref: { provider: "test", id }, variants },
    capabilities: { steer: true },
    listing: "shown",
    listed: true,
    ...change,
  };
}

const SWIFT = option("swift", {}, [
  { modes: ["fast"], ref: { provider: "test", id: "swift-fast" } },
]);

const QUEUER = option("queuer", { capabilities: { steer: false } });

const CATALOG = { models: [SWIFT, QUEUER] };

const ref = (id: string, provider = "test"): ModelRef => ({ provider, id });

const NONE: SessionModel = { option: undefined, modes: [], thinking: undefined, steers: true };

test.each<{
  readonly name: string;
  readonly catalog: typeof CATALOG | undefined;
  readonly choice:
    | { readonly model: ModelRef | undefined; readonly thinking: Thinking | undefined }
    | undefined;
  readonly model: SessionModel;
}>([
  { name: "no choice yet", catalog: CATALOG, choice: undefined, model: NONE },
  {
    name: "no catalog yet keeps the thinking level",
    catalog: undefined,
    choice: { model: ref("swift"), thinking: "high" },
    model: { ...NONE, thinking: "high" },
  },
  {
    name: "a listed model",
    catalog: CATALOG,
    choice: { model: ref("swift"), thinking: "off" },
    model: { option: SWIFT, modes: [], thinking: "off", steers: true },
  },
  {
    name: "a model's fast variant picks the model in fast mode",
    catalog: CATALOG,
    choice: { model: ref("swift-fast"), thinking: undefined },
    model: { option: SWIFT, modes: ["fast"], thinking: undefined, steers: true },
  },
  {
    name: "a model the catalog doesn't list steers",
    catalog: CATALOG,
    choice: { model: ref("gone"), thinking: undefined },
    model: NONE,
  },
  {
    name: "the same id from another provider is not the model",
    catalog: CATALOG,
    choice: { model: ref("queuer", "other"), thinking: undefined },
    model: NONE,
  },
  {
    name: "a model that can't steer only queues",
    catalog: CATALOG,
    choice: { model: ref("queuer"), thinking: undefined },
    model: { option: QUEUER, modes: [], thinking: undefined, steers: false },
  },
])("the session model: $name", (row) => {
  expect(sessionModel(row.catalog, row.choice)).toEqual(row.model);
});
