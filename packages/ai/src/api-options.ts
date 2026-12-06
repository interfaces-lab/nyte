import type { AnthropicOptions } from "./api/anthropic-messages.ts";
import type { OpenAIResponsesOptions } from "./api/openai-responses.ts";
import type { Api, StreamOptions } from "./types.ts";

export interface ApiOptionsMap {
  "anthropic-messages": AnthropicOptions;
  "openai-responses": OpenAIResponsesOptions;
}

export type ApiStreamOptions<TApi extends Api> = StreamOptions &
  (TApi extends keyof ApiOptionsMap ? ApiOptionsMap[TApi] : Record<string, unknown>);
