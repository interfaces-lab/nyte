import { readFile } from "node:fs/promises";
import { FiltersEngine, Request } from "@ghostery/adblocker";
import type { ElectronRequestType } from "@ghostery/adblocker";

type BlockDecision =
  | { readonly kind: "allow" }
  | { readonly kind: "block" }
  | { readonly kind: "redirect"; readonly url: string };

interface RequestDetails {
  readonly url: string;
  readonly resourceType: ElectronRequestType;
  readonly referrer: string;
}

export interface Blocker {
  decide(details: RequestDetails): BlockDecision;
  stylesFor(url: string): string;
}

export function createBlocker(engine: FiltersEngine): Blocker {
  return {
    decide(details) {
      if (details.resourceType === "mainFrame") return { kind: "allow" };

      const request = Request.fromRawDetails({
        url: details.url,
        type: details.resourceType,
        sourceUrl: details.referrer,
      });

      const response = engine.match(request);

      if (response.redirect !== undefined) {
        return { kind: "redirect", url: response.redirect.dataUrl };
      }

      return response.match ? { kind: "block" } : { kind: "allow" };
    },
    stylesFor(url) {
      const hostname = URL.parse(url)?.hostname ?? "";

      if (hostname === "") return "";
      const domain = hostname.split(".").slice(-2).join(".");

      return engine.getCosmeticsFilters({
        url,
        hostname,
        domain,
        getBaseRules: false,
        getInjectionRules: false,
        getExtendedRules: false,
        getRulesFromDOM: false,
        getRulesFromHostname: true,
      }).styles;
    },
  };
}

export function shieldPaused(url: string, allowedHosts: readonly string[]): boolean {
  const hostname = URL.parse(url)?.hostname;

  return (
    hostname !== undefined &&
    allowedHosts.some((host) => hostname === host || hostname.endsWith(`.${host}`))
  );
}

export function parseFilterLists(text: string): FiltersEngine {
  return FiltersEngine.parse(text, {
    enableCompression: true,
    loadExtendedSelectors: false,
    loadGenericCosmeticsFilters: false,
  });
}

export async function loadBlocker(path: string): Promise<Blocker | undefined> {
  try {
    return createBlocker(FiltersEngine.deserialize(await readFile(path)));
  } catch {
    return undefined;
  }
}
