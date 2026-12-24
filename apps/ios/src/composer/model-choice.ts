import { Type } from "typebox";
import { Value } from "typebox/value";
import { MODEL_MODES, modelRefFor } from "@nyte-ai/sdk/view";
import type { ModelChoice, ModelOption, SessionModel } from "@nyte-ai/sdk/view";
import { parseJson } from "../store/saved.ts";
import type { KeyValue } from "../store/saved.ts";
import { ThinkingSchema } from "./draft-records.ts";

const SETTINGS_KEY = "model-settings";

const SettingsSchema = Type.Record(
  Type.String(),
  Type.Object({
    thinking: Type.Optional(ThinkingSchema),
    modes: Type.Array(Type.Enum([...MODEL_MODES])),
  }),
);

function savedSettings(records: KeyValue) {
  const value = parseJson(records.getString(SETTINGS_KEY) ?? "{}");

  return Value.Check(SettingsSchema, value) ? value : {};
}

export function rememberModels(records: KeyValue, ...models: readonly SessionModel[]): void {
  const settings = models.flatMap(({ option, thinking, modes }) =>
    option === undefined ? [] : [[option.key, { thinking, modes }] as const],
  );
  records.set(
    SETTINGS_KEY,
    JSON.stringify({ ...savedSettings(records), ...Object.fromEntries(settings) }),
  );
}

export function rememberedChoice(records: KeyValue, option: ModelOption): ModelChoice {
  const saved = savedSettings(records)[option.key];
  const thinking = option.thinkingLevels.find((level) => level === saved?.thinking);

  return {
    model: modelRefFor(option, saved?.modes ?? []),
    thinking: thinking ?? option.defaultThinking,
  };
}

interface Pick {
  readonly choice: ModelChoice;
  readonly saving: boolean;
  readonly passed: readonly string[];
}

export interface PickState {
  readonly pick?: Pick;
  readonly failure?: string;
}

export type PickAction =
  | { readonly kind: "pick"; readonly choice: ModelChoice; readonly live: ModelChoice | undefined }
  | { readonly kind: "saved"; readonly choice: ModelChoice }
  | { readonly kind: "failed"; readonly choice: ModelChoice; readonly message: string }
  | { readonly kind: "landed" };

export function pickReducer(state: PickState, action: PickAction): PickState {
  switch (action.kind) {
    case "pick": {
      const before = choiceKey(shownChoice(state, action.live));

      return {
        pick: {
          choice: action.choice,
          saving: true,
          passed: [...(state.pick?.passed ?? []), before],
        },
      };
    }
    case "saved":
      return state.pick?.choice === action.choice
        ? { pick: { ...state.pick, saving: false } }
        : state;
    case "failed":
      return state.pick?.choice === action.choice ? { failure: action.message } : state;
    case "landed":
      return {};
    default: {
      const exhaustive: never = action;

      return exhaustive;
    }
  }
}

export function shownChoice(
  { pick }: PickState,
  live: ModelChoice | undefined,
): ModelChoice | undefined {
  if (pick === undefined) return live;
  const now = choiceKey(live);
  const waits = now !== choiceKey(pick.choice) && pick.passed.includes(now);

  return pick.saving || waits ? pick.choice : live;
}

function choiceKey(choice: ModelChoice | undefined): string {
  return JSON.stringify([choice?.model?.provider, choice?.model?.id, choice?.thinking]);
}
