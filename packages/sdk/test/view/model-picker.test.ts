import { expect, test } from "vitest";
import type { StoreModel as ModelRef, StoreThinking as Thinking } from "../../src/server/client.ts";
import type { ModelOption } from "../../src/view/model-catalog.ts";
import { sessionModel } from "../../src/view/model-picker.ts";
import type { SessionModel } from "../../src/view/model-picker.ts";

const SWIFT: ModelOption = {
  key: "test/swift",
  provider: "test",
  agent: false,
  id: "swift",
  name: "swift",
  contextWindow: 1000,
  thinkingLevels: ["off", "high"],
  defaultThinking: "off",
  info: {
    ref: { provider: "test", id: "swift" },
    variants: [{ modes: ["fast"], ref: { provider: "test", id: "swift-fast" } }],
  },
  listing: "shown",
  listed: true,
};

const CATALOG = { models: [SWIFT] };

const ref = (id: string, provider = "test"): ModelRef => ({ provider, id });

const NONE: SessionModel = { option: undefined, modes: [], thinking: undefined };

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
    model: { option: SWIFT, modes: [], thinking: "off" },
  },
  {
    name: "a model's fast variant picks the model in fast mode",
    catalog: CATALOG,
    choice: { model: ref("swift-fast"), thinking: undefined },
    model: { option: SWIFT, modes: ["fast"], thinking: undefined },
  },
  {
    name: "a model the catalog doesn't list",
    catalog: CATALOG,
    choice: { model: ref("gone"), thinking: undefined },
    model: NONE,
  },
  {
    name: "the same id from another provider is not the model",
    catalog: CATALOG,
    choice: { model: ref("swift", "other"), thinking: undefined },
    model: NONE,
  },
])("the session model: $name", (row) => {
  expect(sessionModel(row.catalog, row.choice)).toEqual(row.model);
});
