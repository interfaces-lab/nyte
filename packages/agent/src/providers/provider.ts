import type {
  ModelsKind,
  ModelsModel,
  ModelsProblem,
  ModelsProvider,
  ModelsStep,
} from "@nyte-ai/sdk/server";
import type { Turn } from "../turn.ts";

export type Kind = ModelsKind;

export type Listed = Omit<ModelsProvider, "kind">;

export interface Listing {
  readonly providers: readonly Listed[];
  readonly problems: readonly ModelsProblem[];
}

export interface SignIn {
  readonly provider: string;
  readonly method: string;
  readonly label?: string;
  readonly browser: "host" | "elsewhere";
  readonly signal: AbortSignal;
  show(step: ModelsStep): void;
  ask(step: ModelsStep): Promise<string>;
}

interface AccountRef {
  readonly provider: string;
  readonly account: string;
}

export interface ProbeRequest {
  readonly provider?: string;
  readonly address?: string;
  readonly api?: "openai-completions" | "openai-responses" | "anthropic-messages";
  readonly key?: string;
}

export interface AddProviderRequest {
  readonly name: string;
  readonly address: string;
  readonly api: "openai-completions" | "openai-responses" | "anthropic-messages";
  readonly key?: string;
  readonly models: readonly string[];
}

export interface ProviderEngine {
  readonly kind: Kind;
  readonly name: string;
  owns(id: string): boolean;
  list(): Listing;
  watch(changed: () => void): () => void;
  refresh(signal: AbortSignal): Promise<void>;
  /** Reads the plans' limits again and nothing else. Those that can't be read stay as they were. */
  refreshLimits(signal: AbortSignal): Promise<void>;
  signIn?(request: SignIn): Promise<void> | undefined;
  selectAccount?(account: AccountRef, signal: AbortSignal): Promise<void>;
  renameAccount?(account: AccountRef, label: string, signal: AbortSignal): Promise<void>;
  removeAccount?(account: AccountRef, signal: AbortSignal): Promise<void> | undefined;
  /** Updates the agent on this computer and answers with its version, or nothing when its listing says why not. */
  update?(provider: string): Promise<string | undefined>;
  offered?(provider: string): readonly ModelsModel[];
  probe?(request: ProbeRequest, signal: AbortSignal): Promise<readonly string[]>;
  addProvider?(
    request: AddProviderRequest,
    signal: AbortSignal,
  ): Promise<{ readonly provider: string; readonly file: string }>;
  run(turn: Turn, signal: AbortSignal): Promise<void>;
  close(): Promise<void>;
}

export const AGENT_NAMES: ReadonlyMap<string, string> = new Map([
  ["claude-code", "the Claude Code harness"],
  ["codex-cli", "the Codex harness"],
  ["grok-build", "the Grok Build harness"],
  ["antigravity", "the Antigravity agent"],
  ["opencode-acp", "the OpenCode agent"],
]);

export function assertAllToolKinds(turn: Turn, agent: string): void {
  if (turn.toolKinds === undefined) return;

  throw new Error(
    `This chat may use only some tools, and ${agent} runs its own tools, which Nyte can't hold back. Choose a model Nyte runs itself, then send again.`,
  );
}
