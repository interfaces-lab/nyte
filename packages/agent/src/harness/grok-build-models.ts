import type { ModelsMode, ModelsModel, StoreThinking } from "@nyte-ai/sdk/server";
import { nonEmpty, records } from "../read.ts";
import type { Json } from "../read.ts";
import { parseThinkingLevel } from "../thinking.ts";
import type { GrokModelSelection } from "./grok-build-workers.ts";
import type { SessionModel } from "./harness.ts";

interface Parameter {
  readonly id: string;
  readonly values: readonly string[];
}

const THINKING_ON: StoreThinking = "high";

/** A model from Grok Build's catalog as Nyte lists it: its effort parameter as thinking levels, its fast parameter as a mode. */
export function toModel(model: Json): ModelsModel | undefined {
  const id = nonEmpty(model["id"])?.trim();

  if (id === undefined || id === "") return undefined;
  const { effort, toggle, fast, defaults } = readParameters(model);
  const levels = (effort?.values ?? []).flatMap((value) => parseThinkingLevel(value) ?? []);
  const thinking = [
    ...new Set<StoreThinking>([
      ...(toggle === undefined ? [] : (["off"] as const)),
      ...levels,
      ...(toggle !== undefined && levels.length === 0 ? [THINKING_ON] : []),
    ]),
  ];
  const preferred =
    toggle !== undefined && defaults.get(toggle.id) === "false"
      ? "off"
      : (parseThinkingLevel(effort && defaults.get(effort.id)) ??
        (toggle === undefined ? undefined : THINKING_ON));
  const modes: ModelsMode[] = fast === undefined ? [] : ["fast"];
  const contextWindow = readContextSize(defaults.get("context"));

  return {
    id,
    name: nonEmpty(model["displayName"])?.trim() || id,
    images: true,
    steer: true,
    ...(thinking.length === 0 ? {} : { thinking }),
    ...(preferred !== undefined && thinking.includes(preferred)
      ? { default_thinking: preferred }
      : {}),
    ...(modes.length === 0 ? {} : { modes }),
    ...(contextWindow === undefined ? {} : { context_window: contextWindow }),
  };
}

/** What a run asks for: every parameter the catalog lists set, from its default unless the chosen level or modes say otherwise. */
export function modelSelection(model: Json | undefined, chosen: SessionModel): GrokModelSelection {
  if (model === undefined) return { id: chosen.id };
  const { effort, toggle, fast, defaults: params } = readParameters(model);
  const level = effort?.values.find((value) => parseThinkingLevel(value) === chosen.thinking);

  if (effort !== undefined && level !== undefined) params.set(effort.id, level);
  if (toggle !== undefined && chosen.thinking !== undefined) {
    params.set(toggle.id, chosen.thinking === "off" ? "false" : "true");
  }
  if (fast !== undefined) params.set(fast.id, chosen.modes.includes("fast") ? "true" : "false");
  const chosenParams = [...params].map(([id, value]) => ({ id, value }));

  return {
    id: chosen.id,
    ...(chosenParams.length === 0 ? {} : { params: chosenParams }),
    ...(onlyMaxMode(model, params) ? { maxMode: true } : {}),
  };
}

const EFFORT_PARAMETERS: ReadonlySet<string> = new Set(["effort", "reasoning", "reasoning_effort"]);

function readParameters(model: Json) {
  const all = records(model["parameters"]).flatMap((parameter): Parameter[] => {
    const id = nonEmpty(parameter["id"])?.trim();
    const values = records(parameter["values"]).flatMap(
      (value) => nonEmpty(value["value"])?.trim() ?? [],
    );

    return id === undefined || values.length === 0 ? [] : [{ id, values }];
  });
  const preferred = records(model["variants"]).find((variant) => variant["isDefault"] === true);
  const defaults = new Map(readVariantParams(preferred));

  for (const { id, values } of all) {
    if (!defaults.has(id)) defaults.set(id, id === "fast" ? "false" : (values[0] ?? ""));
  }

  return {
    effort: all.find((parameter) => EFFORT_PARAMETERS.has(parameter.id)),
    toggle: all.find((parameter) => parameter.id === "thinking" && toggles(parameter)),
    fast: all.find((parameter) => parameter.id === "fast" && toggles(parameter)),
    defaults,
  };
}

function toggles({ values }: Parameter): boolean {
  const named = new Set(values.map((value) => value.toLowerCase()));

  return named.size === 2 && named.has("true") && named.has("false");
}

function readVariantParams(variant: Json | undefined): [string, string][] {
  return records(variant?.["params"]).flatMap((param): [string, string][] => {
    const id = nonEmpty(param["id"])?.trim();
    const value = nonEmpty(param["value"])?.trim();

    return id === undefined || value === undefined ? [] : [[id, value]];
  });
}

const CONTEXT_SIZE = /^(\d+(?:\.\d+)?)([km])$/iu;

function readContextSize(value: string | undefined): number | undefined {
  const [, size, unit] = CONTEXT_SIZE.exec(value ?? "") ?? [];
  const tokens = Number(size) * (unit?.toLowerCase() === "m" ? 1_000_000 : 1000);

  return Number.isSafeInteger(tokens) && tokens > 0 ? tokens : undefined;
}

function onlyMaxMode(model: Json, params: ReadonlyMap<string, string>): boolean {
  if (params.size === 0) return false;
  const matching = records(model["variants"]).filter((variant) => {
    const offered = new Map(readVariantParams(variant));

    return [...params].every(([id, value]) => offered.get(id) === value);
  });

  return matching.length > 0 && matching.every((variant) => variant["isMaxMode"] === true);
}
