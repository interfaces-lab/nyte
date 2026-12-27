import type { CatalogOptions, Model } from "./catalog.ts";

export type Fetch = (signal: AbortSignal) => Promise<readonly Model[]>;

/** Loads the catalog, or fails once the wait is over. */
export function loadCatalog(fetch: Fetch, options: CatalogOptions): Promise<readonly Model[]> {
  return fetch(AbortSignal.timeout(options.wait));
}
