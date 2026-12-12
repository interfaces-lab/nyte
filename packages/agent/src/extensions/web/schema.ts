import type { SettingsDeclaration } from "@nyte-ai/sdk/server";

export const WEB_SEARCH_TOOL = "web_search";

export const WEB_FETCH_TOOL = "web_fetch";

export const SEARCH_PROVIDER_SETTING = "web.search.provider";

/** The id of the secret setting that holds one provider's API key. */
export function searchKeySetting(provider: string): string {
  return `web.search.key.${provider}`;
}

export const PROVIDERS = [
  { id: "exa", name: "Exa" },
  { id: "tavily", name: "Tavily" },
  { id: "firecrawl", name: "Firecrawl" },
  { id: "parallel", name: "Parallel" },
] as const;

export type ShippedProvider = (typeof PROVIDERS)[number]["id"];

export const DEFAULT_PROVIDER: ShippedProvider = "parallel";

export const DEFAULT_FETCH_SECONDS = 30;

export const MAX_FETCH_SECONDS = 120;

const SECTION = "Web search";

export const searchSettings: SettingsDeclaration[] = [
  {
    id: SEARCH_PROVIDER_SETTING,
    title: "Web search provider",
    description: "Where web_search sends queries. Each works without a key, rate limited.",
    section: SECTION,
    type: "choice",
    default: DEFAULT_PROVIDER,
    choices: PROVIDERS.map((known) => ({ value: known.id, title: known.name })),
  },
  ...PROVIDERS.map((known): SettingsDeclaration => ({
    id: searchKeySetting(known.id),
    title: `${known.name} API key`,
    description: `Used while ${known.name} is the web search provider.`,
    section: SECTION,
    type: "secret",
  })),
];

export const searchParameters = {
  type: "object",
  additionalProperties: false,
  required: ["query"],
  properties: {
    query: { type: "string", minLength: 1, description: "What to search the web for." },
  },
};

export const fetchParameters = {
  type: "object",
  additionalProperties: false,
  required: ["url"],
  properties: {
    url: { type: "string", minLength: 1, description: "The URL." },
    format: {
      type: "string",
      enum: ["markdown", "text", "html"],
      description: "Default markdown.",
    },
    timeout: {
      type: "number",
      exclusiveMinimum: 0,
      maximum: MAX_FETCH_SECONDS,
      description: `Seconds to wait; default ${DEFAULT_FETCH_SECONDS}.`,
    },
  },
};

export type Format = "markdown" | "text" | "html";

export interface FetchInput {
  readonly url: string;
  readonly format?: Format;
  readonly timeout?: number;
}

/** One hit, as a provider returned it; `published` is milliseconds since the Unix epoch. */
export interface SearchResult {
  readonly url: string;
  readonly title?: string | undefined;
  readonly content?: string | undefined;
  readonly published?: number | undefined;
}
