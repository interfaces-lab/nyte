import { normalizeContext } from "../src/utils/transcript.ts";
import { arch, platform, release } from "node:os";
import { beforeEach, describe, expect, it } from "vitest";
import { stream } from "../src/api/anthropic-messages.ts";
import type { Context, Model } from "../src/types.ts";

interface CapturedRequest {
  headers: Headers;
  body: unknown;
}

const responseBody = [
  `event: message_start\ndata: ${JSON.stringify({
    type: "message_start",
    message: {
      id: "msg_test",
      model: "claude-test",
      usage: { input_tokens: 1, output_tokens: 0 },
    },
  })}`,
  `event: message_delta\ndata: ${JSON.stringify({
    type: "message_delta",
    delta: { stop_reason: "end_turn" },
    usage: { output_tokens: 1 },
  })}`,
  `event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}`,
].join("\n\n");

const requests: CapturedRequest[] = [];
const fetch: typeof globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const body: unknown = await request.clone().json();
  requests.push({ headers: request.headers, body });
  return new Response(responseBody, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
};

const NYTE_USER_AGENT = `nyte (${platform()} ${release()}; ${arch()})`;

const context: Context = {
  systemPrompt: "System prompt.",
  messages: [{ role: "user", content: "Hello", timestamp: Date.now() }],
};

const anthropicModel: Model<"anthropic-messages"> = {
  id: "claude-test",
  name: "Claude Test",
  api: "anthropic-messages",
  provider: "anthropic",
  baseUrl: "https://api.anthropic.com",
  reasoning: false,
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 100_000,
  maxTokens: 4096,
};

const kimiCodingModel: Model<"anthropic-messages"> = {
  ...anthropicModel,
  id: "kimi-for-coding",
  name: "Kimi For Coding",
  provider: "kimi-coding",
  baseUrl: "https://api.kimi.com/coding",
};

beforeEach(() => {
  requests.length = 0;
});

describe("Anthropic-compatible user agents", () => {
  it("uses Nyte's User-Agent by default and lets explicit headers override it", async () => {
    const result = await stream(anthropicModel, normalizeContext(context), {
      apiKey: "anthropic-key",
      fetch,
    }).result();

    expect(result.stopReason).toBe("stop");
    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers.get("x-api-key")).toBe("anthropic-key");
    expect(requests[0]?.headers.get("authorization")).toBeNull();
    expect(requests[0]?.headers.get("user-agent")).toBe(NYTE_USER_AGENT);

    await stream(kimiCodingModel, normalizeContext(context), {
      apiKey: "kimi-key",
      headers: { "User-Agent": "custom-client" },
      fetch,
    }).result();

    expect(requests).toHaveLength(2);
    expect(requests[1]?.headers.get("x-api-key")).toBe("kimi-key");
    expect(requests[1]?.headers.get("authorization")).toBeNull();
    expect(requests[1]?.headers.get("user-agent")).toBe("custom-client");
  });
});
