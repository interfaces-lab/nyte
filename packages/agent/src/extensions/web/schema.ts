import type { XStatic } from "typebox/schema";
import type { SettingsDeclaration, SettingsSection } from "@nyte-ai/sdk/server";

export const WEB_SEARCH_TOOL = "web_search";

export const WEB_FETCH_TOOL = "web_fetch";

export const SEARCH_PROVIDER_SETTING = "web.search.provider";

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

const MAX_FETCH_SECONDS = 120;

const SECTION = "Web Search";

/** The settings section that holds the web search settings. */
export const searchSections: SettingsSection[] = [{ title: SECTION, icon: "globe" }];

/** The web search settings, on the models page: the provider, and a key for each provider. */
export const searchSettings: SettingsDeclaration[] = [
  {
    id: SEARCH_PROVIDER_SETTING,
    title: "Web search provider",
    description: "Where web_search sends queries. Each works without a key, rate limited.",
    page: "models",
    section: SECTION,
    type: "choice",
    default: DEFAULT_PROVIDER,
    choices: PROVIDERS.map((known) => ({ value: known.id, title: known.name })),
  },
  ...PROVIDERS.map((known): SettingsDeclaration => ({
    id: searchKeySetting(known.id),
    title: `${known.name} API key`,
    description: `Used while ${known.name} is the web search provider.`,
    page: "models",
    section: SECTION,
    type: "secret",
  })),
];

/** The JSON Schema of web_search's input. */
export const searchParameters = {
  type: "object",
  additionalProperties: false,
  required: ["query"],
  properties: {
    query: {
      type: "string",
      minLength: 1,
      pattern: String.raw`\S`,
      description: "What to search the web for.",
    },
  },
} as const;

/** The JSON Schema of web_fetch's input. */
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
} as const;

export type Format = "markdown" | "text" | "html";

/** web_fetch's input, as {@link fetchParameters} describes it. */
export type FetchInput = XStatic<typeof fetchParameters>;

export interface SearchResult {
  readonly url: string;
  readonly title?: string | undefined;
  readonly content?: string | undefined;
  readonly published?: number | undefined;
}
