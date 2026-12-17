import type { ProviderRow } from "./provider.ts";

/** The providers Nyte calls itself. */
export const BUILTIN_PROVIDERS: readonly ProviderRow[] = [
  {
    id: "anthropic",
    name: "Anthropic",
    api: "anthropic-messages",
    signIn: [
      { method: "oauth", flow: "anthropic" },
      { method: "api_key", env: ["ANTHROPIC_API_KEY"] },
    ],
  },
  {
    id: "openai",
    name: "OpenAI",
    api: "openai-responses",
    signIn: [{ method: "api_key", env: ["OPENAI_API_KEY"] }],
  },
  {
    id: "openai-codex",
    name: "Codex",
    api: "openai-responses",
    address: "https://chatgpt.com/backend-api/codex",
    signIn: [{ method: "oauth", flow: "chatgpt" }],
  },
];
