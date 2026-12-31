import { createContext, use } from "react";
import type { Context } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";

export interface SelectedWorkspace {
  readonly path: string;
  readonly name: string;
}

/** The folder a workbench shows and the connection that reads it. */
export interface WorkbenchWorkspace {
  readonly workspace: SelectedWorkspace;
  readonly connection: Connection;
}

/** Set by WorkbenchPanel around every workbench view. */
export const WorkbenchWorkspaceContext: Context<WorkbenchWorkspace | undefined> = createContext<
  WorkbenchWorkspace | undefined
>(undefined);

/** The workbench's folder; throws outside WorkbenchPanel. */
export function useWorkbenchWorkspace(): WorkbenchWorkspace {
  const browsed = use(WorkbenchWorkspaceContext);

  if (browsed === undefined) throw new Error("A workbench view renders inside WorkbenchPanel.");

  return browsed;
}
