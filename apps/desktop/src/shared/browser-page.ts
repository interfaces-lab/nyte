import type { BrowserDesign } from "./browser-contract.ts";

export const BROWSER_PAGE_KEY_CHANNEL = "nyte:browser-page-key";

export const BROWSER_PAGE_DESIGN_CHANNEL = "nyte:browser-page-design";

export type DesignMainMessage =
  | { readonly kind: "design"; readonly design: BrowserDesign }
  | { readonly kind: "captured"; readonly id: string };

export const DESIGN_PICK_CHARS = { selector: 2000, text: 2000 } as const;
