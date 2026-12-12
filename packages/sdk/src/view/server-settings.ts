import type { ApiJSON, SettingsSetting } from "../server/client.ts";

/** The value a setting has now: the one set, else its default. */
export function settingValue(setting: Pick<SettingsSetting, "value" | "default">): ApiJSON {
  return setting.value ?? setting.default;
}

/** A number typed into a setting, or why the setting refuses it. */
export type ParsedNumber =
  | { readonly kind: "valid"; readonly value: number }
  | { readonly kind: "invalid"; readonly message: string };

/** Reads what was typed into a number or integer setting, within its bounds. */
export function parseSettingNumber(
  setting: Pick<SettingsSetting, "type" | "min" | "max">,
  typed: string,
): ParsedNumber {
  const value = typed.trim() === "" ? Number.NaN : Number(typed.trim());
  const whole = setting.type === "integer";

  if (
    Number.isFinite(value) &&
    (!whole || Number.isInteger(value)) &&
    (setting.min === undefined || value >= setting.min) &&
    (setting.max === undefined || value <= setting.max)
  ) {
    return { kind: "valid", value };
  }

  return { kind: "invalid", message: numberRule(setting) };
}

function numberRule(setting: Pick<SettingsSetting, "type" | "min" | "max">): string {
  const what = setting.type === "integer" ? "a whole number" : "a number";
  const { min, max } = setting;

  if (min !== undefined && max !== undefined) {
    return `Enter ${what} from ${String(min)} to ${String(max)}.`;
  }
  if (min !== undefined) return `Enter ${what} of at least ${String(min)}.`;
  if (max !== undefined) return `Enter ${what} of at most ${String(max)}.`;

  return `Enter ${what}.`;
}
