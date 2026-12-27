import type { CatalogOptions } from "./catalog.ts";

/** Words the row shown while the catalog loads. */
export function loadingText(options: CatalogOptions, elapsed: number): string {
  if (elapsed < options.wait / 2) return "Loading models";
  return `Still loading, stops after ${options.wait / 1000} s`;
}
