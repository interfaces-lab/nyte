import { anthropicMessagesApi, openaiResponsesApi } from "./apis.ts";
import { anthropicOAuth } from "./auth/oauth/anthropic.ts";
import { openaiCodexOAuth } from "./auth/oauth/openai-codex.ts";
import { fetchAnthropicAccountLimits } from "./limits/anthropic.ts";
import { fetchOpenAICodexAccountLimits } from "./limits/chatgpt.ts";
import type { SignInFlow, WireApi } from "./plugin.ts";

export { BUILTIN_PROVIDERS } from "./rows.ts";
import { usesClaudeSubscription } from "./api/claude-code.ts";

export const BUILTIN_APIS: readonly WireApi[] = [anthropicMessagesApi, openaiResponsesApi];

/** Claude Pro and Max. Anthropic's terms say third-party tools may not collect this sign-in; the owner chose to keep it. */
export const anthropicSignIn: SignInFlow = {
  ...anthropicOAuth,
  id: "anthropic",
  async fetchAccountLimits({ providerId, auth, signal }) {
    if (auth.apiKey === undefined || !usesClaudeSubscription(auth.apiKey)) return undefined;

    return fetchAnthropicAccountLimits(
      { provider: providerId, baseUrl: "https://api.anthropic.com" },
      { apiKey: auth.apiKey, headers: auth.headers, signal },
    );
  },
};

/** ChatGPT Plus and Pro, through the sign-in Codex uses. */
export const chatgptSignIn: SignInFlow = {
  ...openaiCodexOAuth,
  id: "chatgpt",
  fetchAccountLimits: ({ providerId, auth, signal }) =>
    fetchOpenAICodexAccountLimits(
      { provider: providerId, baseUrl: "https://chatgpt.com/backend-api" },
      { apiKey: auth.apiKey, headers: auth.headers, signal },
    ),
};

export const BUILTIN_SIGN_INS: readonly SignInFlow[] = [anthropicSignIn, chatgptSignIn];
