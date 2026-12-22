import { createContext, use } from "react";
import type { ComposerModel } from "./composer-model.ts";

export const ComposerContext = createContext<ComposerModel | undefined>(undefined);

export function useComposerContext(): ComposerModel {
  const composer = use(ComposerContext);

  if (composer === undefined) throw new Error("A composer part is drawn outside its composer.");

  return composer;
}
