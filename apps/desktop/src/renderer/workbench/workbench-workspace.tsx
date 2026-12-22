import { createContext, use } from "react";
import type { Context } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";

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
      readonly connection: Connection;
    };

export const WorkbenchWorkspaceContext: Context<WorkbenchWorkspace> =
  createContext<WorkbenchWorkspace>({ kind: "none" });

export function useWorkbenchWorkspace(): WorkbenchWorkspace {
  return use(WorkbenchWorkspaceContext);
}
