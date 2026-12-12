import { createContext, use } from "react";
import type { Context } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";

/** The folder a workbench shows: the chat's folder, as an absolute path, and its name. */
export interface SelectedWorkspace {
  readonly path: string;
  readonly name: string;
}

export type WorkbenchWorkspace =
  | { readonly kind: "none" }
  | {
      readonly kind: "ready";
      readonly workspace: SelectedWorkspace;
      readonly isChatFolder: boolean;
      /** The server the folder is on; the old app read it from a module, the new one passes it down. */
      readonly connection: Connection;
    };

export const WorkbenchWorkspaceContext: Context<WorkbenchWorkspace> =
  createContext<WorkbenchWorkspace>({ kind: "none" });

export function useWorkbenchWorkspace(): WorkbenchWorkspace {
  return use(WorkbenchWorkspaceContext);
}
