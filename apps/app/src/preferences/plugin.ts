import { isJson } from "@nyte-ai/schema";
import type { Json } from "@nyte-ai/sdk";
import { toast } from "@nyte-ai/ui/toast";
import { Type } from "typebox";
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import { errorMessage } from "../contract/errors.ts";
import { connected } from "../data/connection.ts";
import { hostWatch } from "../data/watches.ts";
import type { Setting } from "./store.ts";

export function pluginSetting<S extends TSchema>(id: string, schema: S): Setting<Static<S>> {
  const store = hostWatch("host");

  return {
    get: () => {
      const value = store.getState().value?.settings.find((setting) => setting.id === id)?.value;

      return Value.Check(schema, value) ? value : undefined;
    },
    set: (value) => {
      if (isJson(value)) void applyPluginSetting(id, value);
    },
    subscribe: store.subscribeByFrame,
  };
}

export function pluginTextSetting(id: string): Setting<string | null> {
  const setting = pluginSetting(id, Type.String());

  return {
    ...setting,
    get: () => {
      const value = setting.get();

      return value === "" ? null : value;
    },
    set: (value) => setting.set(value ?? ""),
  };
}

export async function applyPluginSetting(id: string, value: Json): Promise<void> {
  try {
    const outcome = await (await connected()).settings.apply(id, value);

    if (outcome.kind !== "applied") toast.add({ type: "error", title: "That value isn't valid" });
  } catch (cause) {
    toast.add({ type: "error", title: errorMessage(cause) });
  }
}
