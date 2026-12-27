import { useEffect, useState } from "react";

import { openJournal } from "./journal";

export interface Row {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
}

export type FoldState =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly rows: readonly Row[] };

/** Folds the old host's journal for one method into the rows a screen draws. */
export function useLiveFold(method: string): FoldState & { readonly rows: readonly Row[] } {
  const [state, setState] = useState<FoldState>({ kind: "loading" });
  useEffect(() => openJournal(method, setState), [method]);
  return { rows: [], ...state };
}
