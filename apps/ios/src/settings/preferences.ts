import { Appearance } from "react-native";
import { createMMKV, useMMKVString } from "react-native-mmkv";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { resolveChoice } from "./choice.ts";
import type { Choice, Choices } from "./choice.ts";
import type { TranscriptFont } from "../ui/theme.ts";
import type { Delivery } from "@nyte-ai/sdk";

const store = createMMKV({ id: "nyte.preferences" });

export type Setting<Value extends string> = Choice<Value> & {
  readonly choices: Choices<Value>;
  readonly select: (value: Value) => void;
};

type AppearancePreference = Parameters<typeof Appearance.setColorScheme>[0];

const appearanceChoices = [
  { value: "unspecified", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const satisfies Choices<AppearancePreference>;

const transcriptFontChoices = [
  { value: "system", label: "System" },
  { value: "monospaced", label: "Monospaced" },
] as const satisfies Choices<TranscriptFont>;

function useChoice<Value extends string>(key: string, choices: Choices<Value>): Setting<Value> {
  const [stored, setStored] = useMMKVString(key, store);

  return { ...resolveChoice(choices, stored), choices, select: setStored };
}

const deliveryChoices = [
  { value: "steer", label: "Steer Response" },
  { value: "queue", label: "Queue Message" },
] as const satisfies Choices<Delivery>;

/** What a message sent while the agent works does: steer the current response or wait for it. */
export function useDelivery() {
  return useChoice("composer.delivery", deliveryChoices);
}

export function useAppearance() {
  const setting = useChoice("appearance", appearanceChoices);

  return {
    ...setting,
    select: (value: typeof setting.value) => {
      setting.select(value);
      Appearance.setColorScheme(value);
    },
  };
}

export function useTranscriptFont() {
  return useChoice("transcript.font", transcriptFontChoices);
}

export function useAppliedAppearance(): void {
  const appearance = useAppearance();
  useMountEffect(() => {
    Appearance.setColorScheme(appearance.value);
  });
}
