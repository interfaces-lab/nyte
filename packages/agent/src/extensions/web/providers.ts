import { Type } from "typebox";
import { Value } from "typebox/value";
import { nonEmpty, record, records, str } from "../../read.ts";
import { readCapped } from "./body.ts";
import type { Fetch } from "./body.ts";
import { PROVIDERS, searchKeySetting } from "./schema.ts";
import type { SearchResult, ShippedProvider } from "./schema.ts";

export interface SearchInput {
  readonly query: string;
  readonly key: string | undefined;
  readonly fetch: Fetch;
  readonly signal: AbortSignal;
}

const MAX_RESPONSE_BYTES = 256 * 1024;

const textBlocks = Type.Object({
  content: Type.Array(Type.Object({ type: Type.String(), text: Type.Optional(Type.String()) })),
});

const tavilyResponse = Type.Object({
  results: Type.Array(
    Type.Object({ url: Type.String(), title: Type.String(), content: Type.String() }),
  ),
});

const firecrawlResponse = Type.Object({
  data: Type.Object({
    web: Type.Array(
      Type.Object({
        url: Type.String(),
        title: Type.Optional(Type.Union([Type.String(), Type.Null()])),
        description: Type.Optional(Type.Union([Type.String(), Type.Null()])),
      }),
    ),
  }),
});

const parallelResponse = Type.Object({
  structuredContent: Type.Object({
    results: Type.Array(
      Type.Object({
        url: Type.String(),
        title: Type.Optional(Type.Union([Type.String(), Type.Null()])),
        publish_date: Type.Optional(Type.Union([Type.String(), Type.Null()])),
        excerpts: Type.Array(Type.String()),
      }),
    ),
  }),
});

export const adapters: Readonly<
  Record<ShippedProvider, (input: SearchInput) => Promise<readonly SearchResult[]>>
> = {
  async tavily({ query, key, fetch, signal }) {
    const response = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(key === undefined
          ? { "X-Tavily-Access-Mode": "keyless" }
          : { Authorization: `Bearer ${key}` }),
      },
      body: JSON.stringify({ query, search_depth: "basic", max_results: 8 }),
      signal,
    });

    const body = parse(await answered(response, "tavily"));

    return Value.Check(tavilyResponse, body)
      ? body.results.map((hit) => ({ url: hit.url, title: hit.title, content: hit.content }))
      : [];
  },
  async exa({ query, key, fetch, signal }) {
    const endpoint = new URL("https://mcp.exa.ai/mcp");

    if (key !== undefined) endpoint.searchParams.set("exaApiKey", key);

    const result = await callTool(
      fetch,
      endpoint,
      "exa",
      undefined,
      "web_search_exa",
      {
        query,
        numResults: 8,
      },
      signal,
    );

    const text = Value.Check(textBlocks, result)
      ? (result.content.find((block) => block.text !== undefined)?.text ?? "")
      : "";

    return text.split(/\n\n---\n\n/).flatMap((block) => {
      const url = field(block, "URL");
      const published = field(block, "Published");

      return url === undefined
        ? []
        : [
            {
              url,
              title: field(block, "Title"),
              content: block.match(/^(?:Highlights|Text):\s*\n?([\s\S]*)$/m)?.[1]?.trim(),
              published: published === undefined ? undefined : Date.parse(published),
            },
          ];
    });
  },
  async firecrawl({ query, key, fetch, signal }) {
    const result = await callTool(
      fetch,
      new URL("https://mcp.firecrawl.dev/v2/mcp"),
      "firecrawl",
      key,
      "firecrawl_search",
      { query, limit: 8 },
      signal,
    );

    const text = Value.Check(textBlocks, result)
      ? (result.content.find((block) => block.text !== undefined)?.text ?? "")
      : "";

    const body = parse(text);

    return Value.Check(firecrawlResponse, body)
      ? body.data.web.map((hit) => ({
          url: hit.url,
          title: hit.title ?? undefined,
          content: hit.description ?? undefined,
        }))
      : [];
  },
  async parallel({ query, key, fetch, signal }) {
    const result = await callTool(
      fetch,
      new URL("https://search.parallel.ai/mcp"),
      "parallel",
      key,
      "web_search",
      { objective: query, search_queries: [query] },
      signal,
    );

    return Value.Check(parallelResponse, result)
      ? result.structuredContent.results.map((hit) => ({
          url: hit.url,
          title: hit.title ?? undefined,
          content: hit.excerpts.length === 0 ? undefined : hit.excerpts.join("\n\n"),
          published:
            hit.publish_date === undefined || hit.publish_date === null
              ? undefined
              : Date.parse(hit.publish_date),
        }))
      : [];
  },
};

async function callTool(
  fetch: Fetch,
  url: URL,
  provider: ShippedProvider,
  key: string | undefined,
  tool: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      ...(key === undefined ? {} : { Authorization: `Bearer ${key}` }),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: tool, arguments: args },
    }),
    signal,
  });

  const body = await answered(response, provider);

  const frames = [
    body,
    ...body.split("\n").flatMap((line) => (line.startsWith("data: ") ? [line.slice(6)] : [])),
  ];

  for (const frame of frames) {
    const message = record(parse(frame));

    if (message?.["error"] !== undefined) {
      throw new Error(searchRefusal(provider, str(record(message["error"])?.["message"])));
    }
    if (message === undefined || !("result" in message)) continue;
    const result = record(message["result"]);

    if (result?.["isError"] === true) {
      const said = records(result["content"])
        .map((block) => str(block["text"]) ?? "")
        .join("\n");

      throw new Error(searchRefusal(provider, nonEmpty(said.trim())));
    }

    return message["result"];
  }

  return undefined;
}

function providerName(provider: ShippedProvider): string {
  return PROVIDERS.find((known) => known.id === provider)?.name ?? provider;
}

function searchRefusal(provider: ShippedProvider, reason: string | undefined): string {
  return `${providerName(provider)} refused the search${reason === undefined ? "." : `: ${reason}`}`;
}

async function answered(response: Response, provider: ShippedProvider): Promise<string> {
  const body = new TextDecoder().decode(await readCapped(response, MAX_RESPONSE_BYTES));
  const name = providerName(provider);

  if (response.status === 401) {
    throw new Error(`${name} refused the search (HTTP 401). ${keyHint(name, provider)}`);
  }

  if (response.status === 429) {
    throw new Error(
      `${name} is rate limiting searches (HTTP 429). Try again later. ${keyHint(name, provider)}`,
    );
  }

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${body.trim().slice(0, 200) || response.statusText}`);
  }

  return body;
}

function keyHint(name: string, provider: ShippedProvider): string {
  return `The owner can set an API key for ${name} in the setting ${searchKeySetting(provider)}.`;
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function field(block: string, name: string): string | undefined {
  const value = block.match(new RegExp(`^${name}:\\s*(.+)$`, "m"))?.[1]?.trim();

  return value === undefined || value === "" || value === "N/A" ? undefined : value;
}
