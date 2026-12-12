import { Type } from "typebox";
import type { Static } from "typebox";
import { persisted } from "../lib/persisted.ts";

const ModelSettingsType = Type.Record(
  Type.String(),
  Type.Object({
    thinking: Type.Enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"]),
    fast: Type.Boolean(),
    daybreak: Type.Optional(Type.Boolean()),
  }),
);

const NO_SETTINGS: Static<typeof ModelSettingsType> = {};

/** The thinking level and switches last chosen for each model, by `provider/id`. */
export const modelSettings = persisted("nyte:model-settings:v1", ModelSettingsType, NO_SETTINGS);
