import { webUrl } from "../../shared/browser-contract.ts";
import { pageUrl, previewFile } from "../../shared/file-preview.ts";

const SEARCH_URL = "https://duckduckgo.com/?q=";

function looksLikeHost(value: string): boolean {
  if (/\s/.test(value)) return false;
  const host = value.split(/[/?#]/, 1)[0] ?? "";

  if (host === "localhost" || host.startsWith("localhost:")) return true;

  if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(host)) return true;

  return /^[\w-]+(\.[\w-]+)+(:\d+)?$/.test(host);
}

export function resolveBrowserAddress(input: string): string | undefined {
  const value = input.trim();

  if (value === "") return undefined;
  const direct = pageUrl(value);

  if (direct !== undefined) return direct;

  if (looksLikeHost(value)) {
    const scheme = value.startsWith("localhost") || /^\d/.test(value) ? "http://" : "https://";

    return webUrl(`${scheme}${value}`);
  }

  return searchAddress(value);
}

export function searchAddress(query: string): string {
  return `${SEARCH_URL}${encodeURIComponent(query)}`;
}

export function displayAddress(url: string): string {
  const parsed = URL.parse(url);

  if (parsed?.protocol !== "https:") return previewFile(url)?.path ?? url;

  return parsed.pathname === "/" && parsed.search === "" && parsed.hash === ""
    ? parsed.host
    : `${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`;
}
