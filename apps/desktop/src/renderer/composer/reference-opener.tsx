import { createContext, use } from "react";
import type { MessageReference } from "./message-references.ts";

/** What opening a reference does, or undefined for one that opens nothing; the screen supplies it. */
export type ReferenceOpener = (reference: MessageReference) => (() => void) | undefined;

export const ReferenceOpenerContext = createContext<ReferenceOpener | undefined>(undefined);

export function useReferenceOpener(): ReferenceOpener | undefined {
  return use(ReferenceOpenerContext);
}
