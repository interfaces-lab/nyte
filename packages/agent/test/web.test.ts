import { describe, expect, it } from "vitest";
import { CLIP_CHARS, webFetch } from "../src/extensions/web/fetch.ts";
import { adapters } from "../src/extensions/web/providers.ts";
import { webSearch } from "../src/extensions/web/search.ts";

function recording(body: string, status = 200) {
  const sent: { readonly url: string; readonly headers: Headers; readonly body: unknown }[] = [];

  const fetch: typeof globalThis.fetch = async (input, init) => {
    sent.push({
      url: input instanceof Request ? input.url : String(input),
      headers: new Headers(init?.headers),
      body: JSON.parse(typeof init?.body === "string" ? init.body : "null"),
    });

    return new Response(body, { status });
  };

  return { sent, fetch };
}

const signal = new AbortController().signal;

function frame(result: unknown): string {
  return `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result })}\n\n`;
}

describe("web search adapters", () => {
  it("posts Tavily's REST search keyless or with a bearer key", async () => {
    const { sent, fetch } = recording(
      JSON.stringify({ results: [{ url: "https://a.test", title: "A", content: "aa" }] }),
    );

    expect(await adapters.tavily({ query: "nyte", key: undefined, fetch, signal })).toEqual([
      { url: "https://a.test", title: "A", content: "aa" },
    ]);
    await adapters.tavily({ query: "nyte", key: "tv", fetch, signal });

    expect(sent.map((request) => request.url)).toEqual([
      "https://api.tavily.com/search",
      "https://api.tavily.com/search",
    ]);
    expect(sent[0]?.headers.get("x-tavily-access-mode")).toBe("keyless");
    expect(sent[1]?.headers.get("authorization")).toBe("Bearer tv");
    expect(sent[0]?.body).toEqual({ query: "nyte", search_depth: "basic", max_results: 8 });
  });

  it("calls Exa's MCP route with the key as a query parameter and reads its text blocks", async () => {
    const text = "Title: Nyte\nURL: https://nyte.test\nPublished: N/A\nText: A harness.";
    const { sent, fetch } = recording(frame({ content: [{ type: "text", text }] }));

    expect(await adapters.exa({ query: "nyte", key: "ex", fetch, signal })).toEqual([
      { url: "https://nyte.test", title: "Nyte", content: "A harness." },
    ]);
    expect(sent[0]?.url).toBe("https://mcp.exa.ai/mcp?exaApiKey=ex");
    expect(sent[0]?.body).toEqual({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "web_search_exa", arguments: { query: "nyte", numResults: 8 } },
    });
  });

  it("calls Firecrawl's MCP route with a bearer key and decodes the JSON inside its text block", async () => {
    const payload = {
      success: true,
      data: { web: [{ url: "https://f.test", title: "F", description: null }] },
    };

    const { sent, fetch } = recording(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: { content: [{ type: "text", text: JSON.stringify(payload) }] },
      }),
    );

    expect(await adapters.firecrawl({ query: "nyte", key: "fc", fetch, signal })).toEqual([
      { url: "https://f.test", title: "F" },
    ]);
    expect(sent[0]).toMatchObject({
      url: "https://mcp.firecrawl.dev/v2/mcp",
      body: { params: { name: "firecrawl_search", arguments: { query: "nyte", limit: 8 } } },
    });
    expect(sent[0]?.headers.get("authorization")).toBe("Bearer fc");
  });

  it("calls Parallel's MCP route keyless and reads its structured results", async () => {
    const { sent, fetch } = recording(
      frame({
        content: [],
        structuredContent: {
          results: [{ url: "https://p.test", title: "P", excerpts: ["one", "two"] }],
        },
      }),
    );

    expect(await adapters.parallel({ query: "nyte", key: undefined, fetch, signal })).toEqual([
      { url: "https://p.test", title: "P", content: "one\n\ntwo" },
    ]);
    expect(sent[0]).toMatchObject({
      url: "https://search.parallel.ai/mcp",
      body: {
        params: { name: "web_search", arguments: { objective: "nyte", search_queries: ["nyte"] } },
      },
    });
    expect(sent[0]?.headers.get("authorization")).toBeNull();
  });
});

describe("web_search", () => {
  it("says why a provider refused a search it answered with HTTP 200", async () => {
    const search = (body: string) =>
      webSearch({
        query: "nyte",
        provider: "exa",
        key: () => undefined,
        fetch: recording(body).fetch,
        signal,
      });

    await expect(
      search(frame({ isError: true, content: [{ type: "text", text: "Rate limit exceeded." }] })),
    ).rejects.toThrow("Exa refused the search: Rate limit exceeded.");
    await expect(
      search(
        JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32_602, message: "Bad key" } }),
      ),
    ).rejects.toThrow("Exa refused the search: Bad key");
  });

  it("shows hits as markdown headings with their date and text, and says when there are none", async () => {
    const text =
      "Title: Nyte\nURL: https://nyte.test\nPublished: 2026-01-02T00:00:00.000Z\nText: A harness.\n\n---\n\nTitle: N/A\nURL: https://bare.test\nPublished: N/A";
    const { fetch } = recording(frame({ content: [{ type: "text", text }] }));

    expect(
      await webSearch({ query: "nyte", provider: "exa", key: () => undefined, fetch, signal }),
    ).toBe(
      "## [Nyte](https://nyte.test)\nPublished: 2026-01-02T00:00:00.000Z\n\nA harness.\n\n## [https://bare.test](https://bare.test)",
    );

    const empty = recording(frame({ content: [{ type: "text", text: "" }] }));

    expect(
      await webSearch({
        query: "x",
        provider: "exa",
        key: () => undefined,
        fetch: empty.fetch,
        signal,
      }),
    ).toBe("No search results found. Try a different query.");
  });

  it("falls back to Parallel for a provider it doesn't ship, and names the key setting on a 429", async () => {
    const { sent, fetch } = recording("slow down", 429);

    await expect(
      webSearch({ query: "nyte", provider: "bing", key: () => undefined, fetch, signal }),
    ).rejects.toThrow(
      "Parallel is rate limiting searches (HTTP 429). Try again later. The owner can set an API key for Parallel in the setting web.search.key.parallel.",
    );
    expect(sent[0]?.url).toBe("https://search.parallel.ai/mcp");
  });
});

describe("web_fetch", () => {
  const page = (body: string, headers: Record<string, string>, status = 200) =>
    (async () => new Response(body, { status, headers })) satisfies typeof globalThis.fetch;

  it("refuses a URL that isn't http(s)", async () => {
    await expect(webFetch(page("", {}), { url: "file:///etc/passwd" }, signal)).rejects.toThrow(
      "Fetch an http:// or https:// URL; file:///etc/passwd isn't one.",
    );
  });

  it("cuts a long page from its head and says how much it cut", async () => {
    const text = await webFetch(
      page("a".repeat(40_000), { "content-type": "text/plain" }),
      { url: "https://long.test" },
      signal,
    );

    expect(text.length).toBeLessThanOrEqual(CLIP_CHARS);
    expect(text).toMatch(/^a+\n\n\[… [\d,]+ characters cut\]$/u);
  });

  it("reads a page in the charset it names, or as UTF-8 when it names none it knows", async () => {
    const latin = Uint8Array.of(0x63, 0x61, 0x66, 0xe9);
    const read = (type: string, body: string | Uint8Array<ArrayBuffer>) =>
      webFetch(
        async () => new Response(body, { headers: { "content-type": type } }),
        { url: "https://old.test" },
        signal,
      );

    expect(await read("text/plain; charset=iso-8859-1", latin)).toBe("café");
    expect(await read('text/plain; charset="made-up"', "café")).toBe("café");
  });

  it("turns an XHTML page into markdown", async () => {
    const text = await webFetch(
      page("<html><body><h1>Nyte</h1></body></html>", { "content-type": "application/xhtml+xml" }),
      { url: "https://old.test" },
      signal,
    );

    expect(text).toBe("# Nyte");
  });

  it("refuses a body declared larger than 5 MiB without reading it", async () => {
    await expect(
      webFetch(
        page("tiny", { "content-type": "text/plain", "content-length": String(6 * 1024 * 1024) }),
        { url: "https://big.test" },
        signal,
      ),
    ).rejects.toThrow("The response is larger than 5 MiB.");
  });
});
