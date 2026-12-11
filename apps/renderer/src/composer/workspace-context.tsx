import type { WorkspaceBranch, WorkspaceRepository } from "@nyte-ai/sdk/server";
import {
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
} from "@nyte-ai/ui/menu";
import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import type { WorkspaceRow } from "../feeds/types.ts";
import { isDesktopShell } from "../lib/shell-bridge.ts";
import { BranchSegment } from "./branch-segment.tsx";
import { CONTEXT_ACTIONS, ContextSelector } from "./context-selector.tsx";
import { contextStyles } from "./context-selector.stylex.ts";
import { EnvironmentMenu } from "./environment-menu.tsx";

const INLINE_FOLDERS = 5;

export function folderBasename(folder: string | undefined): string | undefined {
  if (folder === undefined) return undefined;

  const trimmed = folder.trim().replaceAll(/[/\\]+$/gu, "");

  if (trimmed.length === 0) return folder.trim().length > 0 ? "/" : undefined;

  const parts = trimmed.split(/[/\\]/u);
  const last = parts.at(-1);

  return last !== undefined && last.length > 0 ? last : trimmed;
}

function parentHint(path: string): string | undefined {
  const trimmed = path.replaceAll(/[/\\]+$/gu, "");
  const index = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));

  if (index <= 0) return undefined;

  return trimmed.slice(0, index);
}

export interface WorkspaceContextProps {
  readonly active: boolean;
  readonly folder?: string;
  readonly homeLabel?: string;
  readonly workspaces?: readonly WorkspaceRow[];
  readonly repository?: WorkspaceRepository;
  readonly branches?: readonly WorkspaceBranch[];
  readonly branchesLoading?: boolean;
  readonly branchesError?: string;
  readonly showEnvironment?: boolean;
  readonly environmentLabel?: string;
  readonly onSelectFolder?: (folder: string | null) => void;
  readonly onPickFolder?: () => void;
  readonly onLoadBranches?: () => Promise<readonly WorkspaceBranch[]>;
  readonly onCheckoutBranch?: (name: string) => void | Promise<unknown>;
  readonly onCreateBranch?: (name: string) => void | Promise<unknown>;
  readonly onOpenServerSettings?: () => void;
}

export function WorkspaceContext({
  active,
  folder,
  homeLabel = "Home",
  workspaces = [],
  repository,
  branches,
  branchesLoading,
  branchesError,
  showEnvironment = isDesktopShell(),
  environmentLabel,
  onSelectFolder,
  onPickFolder,
  onLoadBranches,
  onCheckoutBranch,
  onCreateBranch,
  onOpenServerSettings,
}: WorkspaceContextProps): ReactElement {
  const currentWorkspace =
    folder === undefined ? undefined : workspaces.find((entry) => entry.path === folder);

  const workspaceName = currentWorkspace?.name ?? folderBasename(folder) ?? homeLabel;

  const recentFolders = workspaces.filter((entry) => entry.path !== folder && entry.exists);

  const workspaceItems = recentFolders.map((entry) => (
    <MenuRadioItem
      key={entry.path}
      value={entry.path}
      icon="folder"
      meta={parentHint(entry.path)}
    >
      <span title={entry.path}>{entry.name}</span>
    </MenuRadioItem>
  ));

  return (
    <div {...props(contextStyles.row)}>
      <ContextSelector
        action={CONTEXT_ACTIONS.selectWorkspace}
        value={workspaceName}
        active={active}
        footer={
          onPickFolder === undefined ? undefined : (
            <MenuItem icon="folder-add" onClick={onPickFolder}>
              Open Folder…
            </MenuItem>
          )
        }
      >
        <MenuRadioGroup
          value={folder ?? "home"}
          onValueChange={(value) => {
            if (value === "home") {
              onSelectFolder?.(null);

              return;
            }

            if (value !== folder) onSelectFolder?.(value);
          }}
        >
          <MenuRadioItem value="home" icon="folder">
            {homeLabel}
          </MenuRadioItem>
          {folder !== undefined && (
            <MenuRadioItem value={folder} icon="folder">
              <span title={folder}>{workspaceName}</span>
            </MenuRadioItem>
          )}
          {workspaceItems.length > 0 && (
            <MenuGroup>
              <MenuGroupLabel>Recent Workspaces</MenuGroupLabel>
              {workspaceItems.slice(0, INLINE_FOLDERS)}
            </MenuGroup>
          )}
          {workspaceItems.length > INLINE_FOLDERS && (
            <MenuSub>
              <MenuSubTrigger icon="folder">More Workspaces</MenuSubTrigger>
              <MenuSubContent>{workspaceItems.slice(INLINE_FOLDERS)}</MenuSubContent>
            </MenuSub>
          )}
        </MenuRadioGroup>
      </ContextSelector>
      {folder !== undefined && (
        <BranchSegment
          repository={repository}
          branches={branches}
          branchesLoading={branchesLoading}
          branchesError={branchesError}
          switchable
          size="md"
          onLoadBranches={onLoadBranches}
          onCheckoutBranch={onCheckoutBranch}
          onCreateBranch={onCreateBranch}
        />
      )}
      {showEnvironment && (
        <EnvironmentMenu
          active={active}
          size="md"
          label={environmentLabel}
          onOpenServerSettings={onOpenServerSettings}
        />
      )}
    </div>
  );
}
