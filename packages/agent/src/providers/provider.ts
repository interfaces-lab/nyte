import type { ModelsKind, ModelsProblem, ModelsProvider, ModelsStep } from "@nyte-ai/sdk/server";
import type { Turn } from "../turn.ts";

/** How a provider's turns are done: Nyte's own loop, an agent's SDK, or an agent over ACP. */
export type Kind = ModelsKind;

/** A provider as its engine lists it. The kind is the engine's, so a provider can't name another. */
export type Listed = Omit<ModelsProvider, "kind">;

/** What an engine has to show: its providers, and the ones it refused with why. */
export interface Listing {
  /** Each lists a model only when the engine can do a turn with it now. */
  readonly providers: readonly Listed[];
  readonly problems: readonly ModelsProblem[];
}

/** One sign-in, as the owner started it and as the engine walks them through it. */
export interface SignIn {
  readonly provider: string;
  /** One of the methods the provider's `sign_in` lists. */
  readonly method: string;
  /** The label the owner gave the account, when they gave one. */
  readonly label?: string;
  /** Where the owner's browser is: on the server's machine, or on another device. */
  readonly browser: "host" | "elsewhere";
  /** Aborts when the owner cancels the sign-in, or nobody has followed it for ten minutes. */
  readonly signal: AbortSignal;
  /** Shows a step that takes no answer: `open` or `waiting`. */
  show(step: ModelsStep): void;
  /** Shows a `paste` or `choose` step and resolves with what the owner sent back. */
  ask(step: ModelsStep): Promise<string>;
}

/** One of a provider's accounts, by the IDs the provider's `accounts` list them under. */
export interface AccountRef {
  readonly provider: string;
  readonly account: string;
}

/**
 * The engine of one kind. It says which providers it has, signs in to them, and does their turns.
 * A provider belongs to one engine, and the layer above keeps its ID out of every other.
 */
export interface ProviderEngine {
  readonly kind: Kind;
  /** What the worker's log calls the engine. */
  readonly name: string;
  /**
   * Whether the provider `id` is this engine's, listed now or not: a turn for one it owns and
   * can't run fails here, saying why, and is never handed to another engine.
   */
  owns(id: string): boolean;
  /** What it has now. Never reads the disk or the network: `refresh` does. */
  list(): Listing;
  /** Calls `changed` whenever `list` would answer differently. Returns what stops it. */
  watch(changed: () => void): () => void;
  /** Looks again: downloads the catalog, reads the owner's files, finds the agents installed. */
  refresh(signal: AbortSignal): Promise<void>;
  /** Signs in to a provider. Absent on an engine whose agents keep their own sign-in. */
  signIn?(request: SignIn): Promise<void>;
  selectAccount?(account: AccountRef, signal: AbortSignal): Promise<void>;
  renameAccount?(account: AccountRef, label: string, signal: AbortSignal): Promise<void>;
  /** Signs out of an account: what it signed in with is deleted. */
  removeAccount?(account: AccountRef, signal: AbortSignal): Promise<void>;
  /**
   * Does one turn. Resolves once the run is answered and rejects with why it failed. `signal`
   * aborts when the claim ends; see `Engine.run`.
   */
  run(turn: Turn, signal: AbortSignal): Promise<void>;
  /** Ends every process it started. */
  close(): Promise<void>;
}

/** The IDs of the agents each engine runs. No provider of another kind may take one. */
export const HARNESS_IDS = ["claude-code", "codex-cli", "pi-cli"] as const;

export const ACP_IDS = ["antigravity", "opencode-acp"] as const;

export const AGENT_IDS: ReadonlySet<string> = new Set<string>([...HARNESS_IDS, ...ACP_IDS]);

/** Each agent's provider ID with what the agent is, for an error about a provider that took the ID. */
export const AGENT_NAMES: ReadonlyMap<string, string> = new Map([
  ["claude-code", "the Claude Code harness"],
  ["codex-cli", "the Codex harness"],
  ["pi-cli", "the Pi harness"],
  ["antigravity", "the Antigravity agent"],
  ["opencode-acp", "the OpenCode agent"],
]);

/**
 * Why a turn that permits only some tools is refused by an engine whose agent runs its own, or
 * undefined when the turn permits them all.
 */
export function refusesToolKinds(turn: Turn, agent: string): string | undefined {
  if (turn.toolKinds === undefined) return undefined;

  return `This chat may use only some tools, and ${agent} runs its own tools, which Nyte can't hold back. Choose a model Nyte runs itself, then send again.`;
}
