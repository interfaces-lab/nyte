import { createContext, use } from "react";
import type { MessageReference } from "../shared/message-references.ts";

export type ReferenceOpener = (reference: MessageReference) => (() => void) | undefined;

export const ReferenceOpenerContext = createContext<ReferenceOpener | undefined>(undefined);

export function useReferenceOpener(): ReferenceOpener | undefined {
  return use(ReferenceOpenerContext);
}
