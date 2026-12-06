import {
  stream as streamAnthropic,
  streamSimple as streamAnthropicSimple,
} from "./api/anthropic-messages.ts";
import {
  stream as streamChatGPT,
  streamSimple as streamChatGPTSimple,
} from "./api/openai-codex-responses.ts";
import {
  stream as streamOpenAI,
  streamSimple as streamOpenAISimple,
} from "./api/openai-responses.ts";
import type { WireApi } from "./plugin.ts";
import type { SimpleStreamOptions, StreamFunction } from "./types.ts";

/** Anthropic's Messages API. */
export const anthropicMessagesApi: WireApi = {
  id: "anthropic-messages",
  stream: streamAnthropic,
  streamSimple: streamAnthropicSimple,
};

/** True for an address at the ChatGPT backend, which speaks Responses over its own transport. */
export function usesChatGPTTransport(address: string): boolean {
  return URL.parse(address)?.hostname === "chatgpt.com";
}

const stream: StreamFunction<"openai-responses"> = (model, context, options) =>
  usesChatGPTTransport(model.baseUrl)
    ? streamChatGPT(model, context, options)
    : streamOpenAI(model, context, options);

const streamSimple: StreamFunction<"openai-responses", SimpleStreamOptions> = (
  model,
  context,
  options,
) =>
  usesChatGPTTransport(model.baseUrl)
    ? streamChatGPTSimple(model, context, options)
    : streamOpenAISimple(model, context, options);

/** OpenAI's Responses API, at api.openai.com or, for a ChatGPT sign-in, at the ChatGPT backend. */
export const openaiResponsesApi: WireApi = { id: "openai-responses", stream, streamSimple };
