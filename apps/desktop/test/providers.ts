import type { ModelsProvider } from "@nyte-ai/sdk/server";

/** Nyte lists API providers whether or not an agent is installed, so a list in a test has at least one. */
export type Providers = readonly [ModelsProvider, ...ModelsProvider[]];

function signedOut(id: string, name: string, change: Partial<ModelsProvider> = {}): ModelsProvider {
  return {
    id,
    name,
    kind: "api",
    configured: false,
    sign_in: [{ method: "api_key", name: "API key" }],
    accounts: [],
    models: [],
    ...change,
  };
}

/** What the engine lists on a Mac with no agent and no account: API providers to sign in to. */
export const API_PROVIDERS: Providers = [
  signedOut("opencode", "OpenCode Zen"),
  signedOut("anthropic", "Anthropic"),
  signedOut("openai", "OpenAI"),
  signedOut("google", "Google"),
];

/** The same list on a Mac where Claude Code is installed and signed out. */
export const SIGNED_OUT_PROVIDERS: Providers = [
  signedOut("claude-code", "Claude Code", { kind: "harness", sign_in: [] }),
  ...API_PROVIDERS,
];
