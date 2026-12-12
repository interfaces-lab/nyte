import { useState } from "react";
import { useMMKVString } from "react-native-mmkv";
import type { SessionInfo, WorkspaceInfo } from "@nyte-ai/sdk";
import { useQuery } from "@tanstack/react-query";
import { describeHostError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { inboxRecord, workspacesRecord } from "../store/records.ts";
import { folderLabel, workspaceProject } from "./project-workspaces.ts";

/** The host store key of the project New Agent starts in. */
export const PROJECT_KEY = "project";

/**
 * The host's projects: the saved list at once, then the host's own once it answers, which is
 * saved in turn. `available` holds the ones a chat can start in, and `chosen` the one New Agent
 * starts in: the person's choice, else the project of the newest chat, else the first one.
 * Worktrees remain in `workspaces` for chat ownership, but never in `all` or `available`.
 */
export type Projects =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string; readonly retry: () => void }
  | {
      readonly kind: "ready";
      readonly workspaces: readonly WorkspaceInfo[];
      readonly all: readonly WorkspaceInfo[];
      readonly available: readonly WorkspaceInfo[];
      readonly chosen: WorkspaceInfo | undefined;
      readonly choose: (id: string) => void;
    };

export function useProjects(): Projects {
  const { client, store, host, newerHost } = useHost();
  const [chosenId, setChosenId] = useMMKVString(PROJECT_KEY, store.data);
  const [saved] = useState(() => workspacesRecord.read(store.records));
  const [cachedSessions] = useState(() => inboxRecord.read(store.records)?.value.sessions ?? []);

  const query = useQuery({
    queryKey: ["projects", host.id],
    staleTime: 30_000,
    queryFn: async (): Promise<readonly WorkspaceInfo[]> => {
      const projects = await client.workspaces.list();
      workspacesRecord.write(store.records, { savedAt: Date.now(), value: projects });

      return projects;
    },
    initialData: saved?.value,
    initialDataUpdatedAt: saved?.savedAt,
  });

  const workspaces = query.data;

  if (workspaces === undefined && query.isError) {
    return {
      kind: "failed",
      message: describeHostError(query.error, newerHost),
      retry: () => void query.refetch(),
    };
  }

  if (workspaces === undefined) return { kind: "loading" };
  const projects = workspaces.filter((workspace) => workspace.isolation === null);
  const available = projects.filter((project) => project.availability.kind === "available");
  const selected = workspaces.find((workspace) => workspace.id === chosenId);
  const selectedProject = selected?.isolation?.source ?? selected?.id;

  return {
    kind: "ready",
    workspaces,
    all: projects,
    available,
    chosen:
      available.find((project) => project.id === selectedProject) ??
      newestChatProject({
        available,
        workspaces,
        sessions: cachedSessions,
      }) ??
      available[0],
    choose: setChosenId,
  };
}

function newestChatProject({
  available,
  workspaces,
  sessions,
}: {
  available: readonly WorkspaceInfo[];
  workspaces: readonly WorkspaceInfo[];
  sessions: readonly SessionInfo[];
}): WorkspaceInfo | undefined {
  let newest: { project: WorkspaceInfo; at: number } | undefined;

  for (const session of sessions) {
    const owner = workspaceProject(session.workspace, workspaces);
    const project = available.find((candidate) => candidate.id === owner);

    if (project !== undefined && (newest === undefined || session.lastActivityAt > newest.at)) {
      newest = { project, at: session.lastActivityAt };
    }
  }

  return newest?.project;
}

/** Where a project lives on the host: its folder's path, or the kind of target it is. */
export function projectPath(project: WorkspaceInfo): string {
  return "path" in project.target ? project.target.path : project.target.kind;
}

/** A project's name: the last part of its path. */
export function projectName(project: WorkspaceInfo): string {
  return folderLabel(projectPath(project)).name;
}
