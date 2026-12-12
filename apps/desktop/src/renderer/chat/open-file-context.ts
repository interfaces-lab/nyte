import { createContext, useContext } from "react";

/**
 * NEW GLUE, standing in for the old app's `useReferenceOpener`: how a tool line opens a file the
 * agent touched. The screen supplies it; until the workbench exists it does nothing.
 */
export type OpenFile = (
  path: string,
  lines?: { readonly start: number; readonly end: number },
) => void;

export const FileOpenerContext = createContext<OpenFile | undefined>(undefined);

export function useFileOpener(): OpenFile | undefined {
  return useContext(FileOpenerContext);
}
