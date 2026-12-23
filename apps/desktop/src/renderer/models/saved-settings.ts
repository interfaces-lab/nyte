import { MODEL_THINKING_LEVELS } from "@nyte-ai/sdk/view";
import { Type } from "typebox";
import type { Static } from "typebox";
import { persisted } from "../lib/persisted.ts";

const ModelSettingsType = Type.Record(
  Type.String(),
  Type.Object({
    thinking: Type.Enum([...MODEL_THINKING_LEVELS]),
    fast: Type.Boolean(),
    daybreak: Type.Optional(Type.Boolean()),
    ultracode: Type.Optional(Type.Boolean()),
  }),
);

const NO_SETTINGS: Static<typeof ModelSettingsType> = {};

export const modelSettings = persisted("nyte:model-settings:v1", ModelSettingsType, NO_SETTINGS);
