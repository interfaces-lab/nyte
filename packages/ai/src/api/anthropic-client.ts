import Anthropic from "@anthropic-ai/sdk";
import type {
  AnthropicMessagesCompat,
  Model,
  ProviderHeaders,
  TranscriptContext,
} from "../types.ts";
import { hasHeader, mergeProviderHeaders } from "../utils/headers.ts";
import { getNyteUserAgent } from "../utils/nyte-user-agent.ts";
import { getCurrentTools } from "../utils/transcript.ts";
import { claudeCodeVersion, usesClaudeSubscription } from "./claude-code.ts";

const FINE_GRAINED_TOOL_STREAMING_BETA = "fine-grained-tool-streaming-2025-05-14";

export const FAST_MODE_BETA = "fast-mode-2026-02-01";

const INTERLEAVED_THINKING_BETA = "interleaved-thinking-2025-05-14";

const SERVER_SIDE_FALLBACK_BETA = "server-side-fallback-2026-07-01";

export const MID_CONVERSATION_TOOL_CHANGES_BETA = "mid-conversation-tool-changes-2026-07-01";

export function shouldUseServerSideFallbackBeta(model: Model<"anthropic-messages">): boolean {
  return (model.compat?.allowedFallbackModels?.length ?? 0) > 0;
}

export function getAnthropicCompat(
  model: Model<"anthropic-messages">,
): Required<Omit<AnthropicMessagesCompat, "forceAdaptiveThinking" | "allowedFallbackModels">> {
  return {
    supportsEagerToolInputStreaming: model.compat?.supportsEagerToolInputStreaming ?? true,
    supportsLongCacheRetention: model.compat?.supportsLongCacheRetention ?? true,
    sendSessionAffinityHeaders: model.compat?.sendSessionAffinityHeaders ?? false,
    supportsCacheControlOnTools: model.compat?.supportsCacheControlOnTools ?? true,
    supportsTemperature: model.compat?.supportsTemperature ?? true,
    allowEmptySignature: model.compat?.allowEmptySignature ?? false,
    supportsStrictTools: model.compat?.supportsStrictTools ?? false,
    supportsMidConvoSystemMessages: model.compat?.supportsMidConvoSystemMessages ?? false,
    supportsMidConvoToolChanges: model.compat?.supportsMidConvoToolChanges ?? false,
    supportsToolReferences:
      model.compat?.supportsToolReferences ?? defaultSupportsToolReferences(model),
  };
}

function defaultSupportsToolReferences(model: Model<"anthropic-messages">): boolean {
  if (model.provider !== "anthropic" || model.id.includes("haiku")) return false;
  const version = model.id.match(/^claude-(?:opus|sonnet|fable)-(\d+)(?:-(\d+))?(?:-|$)/);

  if (!version) return false;
  const major = Number(version[1]);
  const minor = version[2] && version[2].length < 8 ? Number(version[2]) : 0;

  return major > 4 || (major === 4 && minor >= 5);
}

export function mergeAnthropicHeaders(
  ...headerSources: (ProviderHeaders | undefined)[]
): ProviderHeaders {
  const merged = mergeProviderHeaders(...headerSources);

  for (const name of Object.keys(merged)) {
    if (name.toLowerCase() === "anthropic-beta") delete merged[name];
  }

  for (const headers of headerSources) {
    for (const [name, value] of Object.entries(headers ?? {})) {
      if (name.toLowerCase() === "anthropic-beta") merged[name] = value;
    }
  }

  return merged;
}

export function appendAnthropicBeta(
  headers: ProviderHeaders,
  beta: string | undefined,
): ProviderHeaders {
  if (!beta) return headers;
  const values: string[] = [];

  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() !== "anthropic-beta") continue;
    delete headers[name];

    if (value === null) continue;

    for (const entry of value.split(",")) {
      const normalized = entry.trim();

      if (normalized && !values.includes(normalized)) values.push(normalized);
    }
  }

  if (!values.includes(beta)) values.push(beta);
  headers["anthropic-beta"] = values.join(",");

  return headers;
}

function mergeClientHeaders(...headerSources: (ProviderHeaders | undefined)[]): ProviderHeaders {
  return mergeAnthropicHeaders({ "User-Agent": getNyteUserAgent() }, ...headerSources);
}

export function assertRequestAuth(
  provider: string,
  apiKey: string | undefined,
  headers: ProviderHeaders | undefined,
): void {
  if (!apiKey && !hasHeader(headers, "authorization") && !hasHeader(headers, "x-api-key")) {
    throw new Error(`No API key for provider: ${provider}`);
  }
}

class PiAnthropic extends Anthropic {
  protected override _shouldResolveDefaultCredentials(): boolean {
    return false;
  }
}

/** The Anthropic SDK adds `/v1` itself; models.dev's addresses already end in it. */
export function anthropicBaseUrl(address: string): string {
  return address.replace(/\/+$/u, "").replace(/\/v1$/u, "");
}

export function createClient(
  model: Model<"anthropic-messages">,
  apiKey: string | undefined,
  interleavedThinking: boolean,
  useFineGrainedToolStreamingBeta: boolean,
  useServerSideFallbackBeta: boolean,
  useFastModeBeta: boolean,
  useMidConversationToolChangesBeta: boolean,
  optionsHeaders?: ProviderHeaders,
  fetch?: typeof globalThis.fetch,
  sessionId?: string,
) {
  const baseURL = anthropicBaseUrl(model.baseUrl);
  const needsInterleavedBeta = interleavedThinking && model.compat?.forceAdaptiveThinking !== true;
  const betaFeatures: string[] = [];

  if (useFineGrainedToolStreamingBeta) {
    betaFeatures.push(FINE_GRAINED_TOOL_STREAMING_BETA);
  }

  if (needsInterleavedBeta) {
    betaFeatures.push(INTERLEAVED_THINKING_BETA);
  }

  if (useServerSideFallbackBeta) {
    betaFeatures.push(SERVER_SIDE_FALLBACK_BETA);
  }

  if (useMidConversationToolChangesBeta) {
    betaFeatures.push(MID_CONVERSATION_TOOL_CHANGES_BETA);
  }

  const browserHeaders: ProviderHeaders = {
    accept: "application/json",
    "anthropic-dangerous-direct-browser-access": "true",
  };

  if (betaFeatures.length > 0) browserHeaders["anthropic-beta"] = betaFeatures.join(",");

  if (apiKey && usesClaudeSubscription(apiKey)) {
    const client = new PiAnthropic({
      apiKey: null,
      authToken: apiKey,
      baseURL,
      dangerouslyAllowBrowser: true,
      fetch,
      defaultHeaders: appendAnthropicBeta(
        mergeClientHeaders(
          {
            accept: "application/json",
            "anthropic-dangerous-direct-browser-access": "true",
            "anthropic-beta": ["claude-code-20250219", "oauth-2025-04-20", ...betaFeatures].join(
              ",",
            ),
            "user-agent": `claude-cli/${claudeCodeVersion}`,
            "x-app": "cli",
          },
          model.headers,
          optionsHeaders,
        ),
        useFastModeBeta ? FAST_MODE_BETA : undefined,
      ),
    });

    return { client, isOAuthToken: true };
  }

  const sessionAffinityHeaders: ProviderHeaders =
    sessionId && getAnthropicCompat(model).sendSessionAffinityHeaders
      ? { "x-session-affinity": sessionId }
      : {};

  const defaultHeaders = mergeClientHeaders(
    browserHeaders,
    sessionAffinityHeaders,
    model.headers,
    optionsHeaders,
  );

  if (useFastModeBeta) appendAnthropicBeta(defaultHeaders, FAST_MODE_BETA);

  const client = new PiAnthropic({
    apiKey: null,
    authToken: null,
    baseURL,
    dangerouslyAllowBrowser: true,
    fetch,
    defaultHeaders: mergeAnthropicHeaders({ "x-api-key": apiKey ?? null }, defaultHeaders),
  });

  return { client, isOAuthToken: false };
}

export function shouldUseFineGrainedToolStreamingBeta(
  model: Model<"anthropic-messages">,
  context: TranscriptContext,
): boolean {
  return (
    getCurrentTools(context.messages).length > 0 &&
    !getAnthropicCompat(model).supportsEagerToolInputStreaming
  );
}
