import { createContext, useContext } from "react";

export type OpenFile = (
  path: string,
  lines?: { readonly start: number; readonly end: number },
) => void;

export const FileOpenerContext = createContext<OpenFile | undefined>(undefined);

export function useFileOpener(): OpenFile | undefined {
  return useContext(FileOpenerContext);
}
