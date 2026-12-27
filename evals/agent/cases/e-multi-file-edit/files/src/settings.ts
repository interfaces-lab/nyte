import type { CatalogOptions } from "./catalog.ts";

export const defaults: CatalogOptions = { showHidden: false, wait: 5_000 };

/** Fills in what a settings file leaves out. */
export function withDefaults(settings: Partial<CatalogOptions>): CatalogOptions {
  return { ...defaults, ...settings };
}
