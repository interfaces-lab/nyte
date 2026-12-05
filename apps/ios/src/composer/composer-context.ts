import { createContext, use } from "react";
import type { ComposerModel } from "./composer-model.ts";

/** The composer's model, for the capsule, its notes and what it grows into. */
export const ComposerContext = createContext<ComposerModel | undefined>(undefined);

export function useComposerContext(): ComposerModel {
  const composer = use(ComposerContext);

  if (composer === undefined) throw new Error("A composer part is drawn outside its composer.");

  return composer;
}
