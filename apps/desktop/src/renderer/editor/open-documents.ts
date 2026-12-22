import { useEffect, useState, useSyncExternalStore } from "react";
import type { DocumentSession } from "../editing/document-session.ts";
import { listenerSet } from "../lib/listener-set.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { findSymbols } from "./outline.ts";
import type { OutlineSymbol } from "./outline.ts";

const SETTLE_MS = 250;

const documents = new Map<string, DocumentSession>();

const listeners = listenerSet();

function documentKey(view: WorkbenchViewKey, path: string): string {
  return `${view}\n${path}`;
}

export function holdDocument(
  view: WorkbenchViewKey,
  path: string,
  session: DocumentSession,
): () => void {
  const key = documentKey(view, path);

  documents.set(key, session);
  listeners.notify();

  return () => {
    if (documents.get(key) !== session) return;
    documents.delete(key);
    listeners.notify();
  };
}

export function useOpenDocument(
  view: WorkbenchViewKey,
  path: string | undefined,
): DocumentSession | undefined {
  return useSyncExternalStore(listeners.subscribe, () =>
    path === undefined ? undefined : documents.get(documentKey(view, path)),
  );
}

const NO_SYMBOLS: readonly OutlineSymbol[] = [];

/** A document's symbols, read again once typing pauses. Nothing is read while `shown` is false. */
export function useSymbols(
  path: string | undefined,
  document: DocumentSession | undefined,
  shown: boolean,
): readonly OutlineSymbol[] {
  const [symbols, setSymbols] = useState(NO_SYMBOLS);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- follows the open document's text, which lives outside React
  useEffect(() => {
    if (!shown || path === undefined || document === undefined) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const read = (): void => setSymbols(findSymbols(path, document.text()));

    read();

    const unsubscribe = document.subscribe(() => {
      clearTimeout(timer);
      timer = setTimeout(read, SETTLE_MS);
    });

    return () => {
      unsubscribe();
      clearTimeout(timer);
      setSymbols(NO_SYMBOLS);
    };
  }, [path, document, shown]);

  return symbols;
}
