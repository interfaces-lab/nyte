import { describe, expect, it } from "vitest";
import { probeModels } from "../../src/api/probe.ts";

const probe = {
  address: "https://example.test/v1/",
  api: "anthropic-messages",
  key: "test",
} as const;

describe("checking a pasted API key", () => {
  it("sends the key in the provider's chosen header", async () => {
    const sent: Headers[] = [];
    const fetcher: typeof fetch = async (url, options) => {
      expect(url).toBe("https://example.test/v1/models");
      sent.push(new Headers(options?.headers));
      return Response.json({ data: [] });
    };
    const { signal } = new AbortController();

    await probeModels(probe, fetcher, signal);
    await probeModels({ ...probe, bearer: true }, fetcher, signal);
    await probeModels({ ...probe, api: "openai-responses" }, fetcher, signal);
    expect(
      sent.map((headers) => [
        headers.get("x-api-key"),
        headers.get("authorization"),
        headers.get("anthropic-version"),
      ]),
    ).toEqual([
      ["test", null, "2023-06-01"],
      [null, "Bearer test", "2023-06-01"],
      [null, "Bearer test", null],
    ]);
  });

  it.each([401, 403])("refuses a key on HTTP %i", async (status) => {
    const result = await probeModels(
      probe,
      async () => new Response(null, { status }),
      new AbortController().signal,
    );
    expect(result.kind).toBe("refused");
  });

  it("propagates cancellation instead of treating a stopped check as an outage", async () => {
    const controller = new AbortController();
    controller.abort(new Error("cancelled"));
    await expect(
      probeModels(
        probe,
        async () => {
          throw controller.signal.reason;
        },
        controller.signal,
      ),
    ).rejects.toThrow("cancelled");
  });
});
