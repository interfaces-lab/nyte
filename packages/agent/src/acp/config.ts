import type { ModelsModel, StoreThinking } from "@nyte-ai/sdk/server";
import type { RpcCallOptions } from "../agents/rpc.ts";
import type {
  AcpClient,
  ConfigOption,
  SessionChoice,
  SessionSetup,
  SessionUpdate,
} from "./client.ts";

const LEVELS: readonly StoreThinking[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

const SYNONYMS: ReadonlyMap<string, StoreThinking> = new Map([["none", "off"]]);

/**
 * A session's settings as the agent last reported them: from its setup, the answers to what Nyte
 * set, and the updates it sent since.
 */
export interface SessionView {
  configOptions: readonly ConfigOption[];
  models?: SessionChoice;
  mode?: string;
  /** What the session has cost so far, in USD, once the agent said. */
  cost?: number;
}

export function sessionView(setup: SessionSetup): SessionView {
  return {
    configOptions: setup.configOptions ?? [],
    models: setup.models,
    mode: setup.modes?.current,
  };
}

/** Takes in an update that changes the session's settings. */
export function follow(view: SessionView, update: SessionUpdate): void {
  if (update.type === "config") view.configOptions = update.options;
  else if (update.type === "mode") view.mode = update.mode;
  else if (update.type === "usage" && update.cost !== undefined) view.cost = update.cost;
}

/** The models a session offers: its `model` config option when it has one, else its `models`. */
export function offeredModels(view: SessionView): SessionChoice {
  const option = findSelect(view, "model");

  return option === undefined
    ? (view.models ?? { values: [] })
    : { current: option.current, values: option.values };
}

/**
 * Makes `model` the session's model, through the config option when the agent has one, else
 * `session/set_model`. Resolves false when the session doesn't offer it.
 */
export async function selectModel(
  client: AcpClient,
  session: string,
  view: SessionView,
  model: string,
  options: RpcCallOptions,
): Promise<boolean> {
  const option = findSelect(view, "model");

  if (option !== undefined) {
    if (!option.values.some((value) => value.value === model)) return false;
    if (option.current !== model) await setOption(client, session, view, option, model, options);

    return true;
  }

  if (view.models === undefined || !view.models.values.some((value) => value.value === model)) {
    return false;
  }

  if (view.models.current !== model) {
    await client.setModel(session, model, options);
    view.models = { ...view.models, current: model };
  }

  return true;
}

/**
 * Sets the thinking level nearest `wanted` that the session's model offers, when it offers any.
 * A level it doesn't offer is never a reason to fail the turn.
 */
export async function applyThinking(
  client: AcpClient,
  session: string,
  view: SessionView,
  wanted: StoreThinking | undefined,
  options: RpcCallOptions,
): Promise<void> {
  const option = findThinking(view);

  if (option === undefined || wanted === undefined) return;
  const offered = readLevels(option);
  const level = nearest(wanted, [...offered.keys()]);
  const value = level === undefined ? undefined : offered.get(level);

  if (value === undefined || value === option.current) return;
  await setOption(client, session, view, option, value, options);
}

/**
 * Every model the session offers as Nyte lists it, with the thinking levels each offers, found
 * by selecting each in turn. A model the agent refuses to select is left out; once `signal`
 * aborts, the rest are listed without their levels.
 */
export async function catalog(
  client: AcpClient,
  session: string,
  view: SessionView,
  traits: Pick<ModelsModel, "images" | "steer">,
  signal: AbortSignal,
): Promise<ModelsModel[]> {
  const models: ModelsModel[] = [];

  for (const offered of offeredModels(view).values) {
    let levels: Pick<ModelsModel, "thinking" | "default_thinking"> = {};

    if (!signal.aborted) {
      try {
        if (!(await selectModel(client, session, view, offered.value, { signal }))) continue;
        levels = thinkingLevels(view);
      } catch {
        if (!signal.aborted) continue;
      }
    }

    models.push({
      id: offered.value,
      name: offered.name,
      context_window: 0,
      max_tokens: 0,
      ...traits,
      ...levels,
    });
  }

  return models;
}

function thinkingLevels(view: SessionView): Pick<ModelsModel, "thinking" | "default_thinking"> {
  const option = findThinking(view);

  if (option === undefined) return {};
  const offered = readLevels(option);
  const thinking = LEVELS.filter((level) => offered.has(level));
  const current = option.values.find((value) => value.value === option.current);
  const level = current === undefined ? undefined : matchLevel(current.value, current.name);

  if (thinking.length === 0) return {};

  return level === undefined ? { thinking } : { thinking, default_thinking: level };
}

function nearest(
  wanted: StoreThinking,
  offered: readonly StoreThinking[],
): StoreThinking | undefined {
  if (offered.includes(wanted)) return wanted;
  const rank = LEVELS.indexOf(wanted);
  const candidates = offered.filter((level) => level !== "off");

  return candidates.toSorted(
    (left, right) =>
      Math.abs(LEVELS.indexOf(left) - rank) - Math.abs(LEVELS.indexOf(right) - rank) ||
      LEVELS.indexOf(right) - LEVELS.indexOf(left),
  )[0];
}

function readLevels(option: ConfigOption): Map<StoreThinking, string> {
  const offered = new Map<StoreThinking, string>();

  for (const value of option.values) {
    const level = matchLevel(value.value, value.name);

    if (level !== undefined && !offered.has(level)) offered.set(level, value.value);
  }

  return offered;
}

function matchLevel(...names: readonly string[]): StoreThinking | undefined {
  for (const name of names) {
    const key = name.trim().toLowerCase();
    const level = LEVELS.find((known) => known === key) ?? SYNONYMS.get(key);

    if (level !== undefined) return level;
  }

  return undefined;
}

function findThinking(view: SessionView): ConfigOption | undefined {
  return findSelect(view, "thought_level") ?? findSelect(view, "thinking");
}

function findSelect(view: SessionView, category: string): ConfigOption | undefined {
  return view.configOptions.find(
    (option) =>
      option.category === category && option.type === "select" && option.values.length > 0,
  );
}

async function setOption(
  client: AcpClient,
  session: string,
  view: SessionView,
  option: ConfigOption,
  value: string,
  options: RpcCallOptions,
): Promise<void> {
  const sent = await client.setConfigOption(session, option.id, value, options);

  view.configOptions =
    sent ??
    view.configOptions.map((known) =>
      known.id === option.id ? { ...known, current: value } : known,
    );
}
