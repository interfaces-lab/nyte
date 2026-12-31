import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceRepository, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { actionFailureMessage, folderBasename, refusedMessage } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import type { ButtonProps } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuSwitchItem,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { toast } from "@nyte-ai/ui/toast";
import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { useRead } from "../workbench/git.ts";
import { contextBarStyles } from "./context-bar.stylex.ts";
import { ContextMeter } from "./context-meter.tsx";
import type { DraftWorktree } from "./drafts.ts";
import { useChangesHere } from "../hosts/bring-changes.ts";
import { hostsBridge, shownHost, thisComputer } from "../lib/hosts-bridge.ts";
import { CloneDialog, cloneHere } from "../hosts/clone-dialog.tsx";
import { showHostDialog } from "../hosts/dialogs.tsx";
import { HostMenuItems } from "../hosts/host-menu-items.tsx";
import { useHostName } from "./host-name.ts";
import type { ChatContext } from "./context-meter.tsx";
import { NewBranchDialog } from "./new-branch-dialog.tsx";

const INLINE_WORKSPACES = 5;

export type ContextBarSize = "xs" | "sm";

export type WorkspaceOption = Pick<WorkspacesWorkspace, "path" | "name" | "exists">;

function parentPathHint(path: string): string | undefined {
  const trimmed = path.replaceAll(/[/\\]+$/gu, "");
  const index = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (index <= 0) return undefined;
  return trimmed.slice(0, index);
}

function ContextChipButton({
  size,
  icon,
  label,
  value,
  chevron = true,
  ...rest
}: Omit<
  ButtonProps,
  "size" | "variant" | "icon" | "iconOnly" | "children" | "aria-label" | "xstyle"
> & {
  readonly size: ContextBarSize;
  readonly icon?: IconName;
  readonly label: string;
  readonly value: string;
  readonly chevron?: boolean;
}): ReactElement {
  return (
    <Button variant="ghost" size={size} xstyle={contextBarStyles.controlLayout} {...rest}>
      {icon !== undefined && (
        <span {...props(contextBarStyles.icon)}>
          <Icon name={icon} size={size} />
        </span>
      )}
      <span {...props(truncate, contextBarStyles.text)}>
        <span {...props(srOnly)}>{`${label}: `}</span>
        {value}
      </span>
      {chevron && (
        <span {...props(contextBarStyles.icon, contextBarStyles.footerChevron)}>
          <Icon name="chevron-down" size="2xs" />
        </span>
      )}
    </Button>
  );
}

function copyText(value: string, what: string): void {
  void navigator.clipboard
    .writeText(value)
    .catch(() => toast.add({ type: "error", title: `Couldn’t copy the ${what}.` }));
}

export interface WorktreeChoice {
  readonly worktree: DraftWorktree | undefined;
  readonly onChange: (next: DraftWorktree | undefined) => void;
}

function BranchMenu({
  connection,
  repository,
  size,
  choice,
}: {
  readonly connection: Connection | undefined;
  readonly repository: WorkspaceRepository | undefined;
  readonly size: ContextBarSize;
  readonly choice?: WorktreeChoice;
}): ReactElement | null {
  const [open, setOpen] = useState(false);
  const [naming, setNaming] = useState(false);
  const root = repository?.root;

  const refs = useRead(
    open && connection !== undefined && root !== undefined ? `git.refs:${root}` : undefined,
    async () =>
      connection === undefined || root === undefined
        ? []
        : (await connection.call("git.refs", { folder: root })).branches,
  );

  const changes = useChangesHere(choice === undefined ? undefined : root);

  if (repository === undefined) return null;
  const { branch, head } = repository;
  const current = branch ?? (head === undefined ? undefined : `Detached ${head.slice(0, 7)}`);

  if (current === undefined) return null;
  const worktree = choice?.worktree;
  const from = worktree?.from ?? current;
  const bringing = worktree?.bring !== undefined;

  return (
    <>
      <Menu open={open} onOpenChange={(next) => setOpen(next)}>
        <MenuTrigger
          render={
            worktree === undefined ? (
              <ContextChipButton size={size} icon="git-branch" label="Branch" value={current} />
            ) : (
              <ContextChipButton
                size={size}
                icon="fork"
                label="New worktree"
                value={bringing ? "Worktree with my changes" : `Worktree from ${from}`}
              />
            )
          }
        />
        <MenuContent
          side={size === "sm" ? "bottom" : "top"}
          xstyle={contextBarStyles.menu}
          footer={
            <>
              {choice !== undefined && (
                <MenuSwitchItem
                  icon="fork"
                  checked={worktree !== undefined}
                  closeOnClick={false}
                  onCheckedChange={(on) => choice.onChange(on ? {} : undefined)}
                >
                  New Worktree
                </MenuSwitchItem>
              )}
              {changes !== undefined && choice !== undefined && (
                <MenuSwitchItem
                  icon="laptop"
                  title={`${String(changes.files)} uncommitted ${changes.files === 1 ? "file" : "files"} on ${thisComputer()}`}
                  checked={bringing}
                  closeOnClick={false}
                  onCheckedChange={(on) => choice.onChange(on ? { bring: changes.folder } : {})}
                >
                  Bring My Changes
                </MenuSwitchItem>
              )}
              {connection !== undefined && worktree === undefined && (
                <MenuItem icon="plus" onClick={() => setNaming(true)}>
                  New Branch…
                </MenuItem>
              )}
              {branch === undefined ? (
                head !== undefined && (
                  <MenuItem icon="copy" onClick={() => copyText(head, "commit hash")}>
                    Copy Commit Hash
                  </MenuItem>
                )
              ) : (
                <MenuItem icon="copy" onClick={() => copyText(branch, "branch name")}>
                  Copy Branch Name
                </MenuItem>
              )}
            </>
          }
        >
          <MenuRadioGroup
            value={worktree === undefined ? (branch ?? "") : from}
            onValueChange={(value) => {
              if (typeof value !== "string") return;
              if (worktree !== undefined) {
                choice?.onChange({ from: value });

                return;
              }
              void connection
                ?.call("git.checkout", { folder: repository.root, branch: value })
                .catch((cause: unknown) => {
                  const failed =
                    refusedMessage(cause, `Switching to ${value}`) ?? actionFailureMessage(cause);

                  toast.add({ type: "error", title: failed.text, description: failed.detail });
                });
            }}
          >
            {(refs.data ?? []).map((each) => (
              <MenuRadioItem key={each.name} value={each.name} icon="git-branch">
                <span title={each.name}>{each.name}</span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
          {refs.isLoading && <MenuItem disabled>Loading Branches…</MenuItem>}
          {refs.isError && <MenuItem disabled>Couldn’t List Branches</MenuItem>}
        </MenuContent>
      </Menu>
      {naming && connection !== undefined && (
        <NewBranchDialog
          connection={connection}
          folder={repository.root}
          onClose={() => setNaming(false)}
        />
      )}
    </>
  );
}

function MachineMenu({
  connection,
  size,
}: {
  readonly connection: Connection | undefined;
  readonly size: ContextBarSize;
}): ReactElement {
  const machine = useHostName(connection);

  return (
    <Menu>
      <MenuTrigger
        render={
          <ContextChipButton
            size={size}
            icon={shownHost() === null ? "laptop" : "imac"}
            label="Host"
            value={machine}
          />
        }
      />
      <MenuContent side={size === "sm" ? "bottom" : "top"} xstyle={contextBarStyles.menu}>
        <HostMenuItems name={machine} />
      </MenuContent>
    </Menu>
  );
}

function CloneItem({
  connection,
  into,
  onCloned,
}: {
  readonly connection: Connection;
  readonly into: string | undefined;
  readonly onCloned: (path: string) => void;
}): ReactElement | null {
  if (!connection.supports("workspaces.clone")) return null;

  return (
    <MenuItem
      icon="git-branch"
      onClick={() =>
        showHostDialog((close) => (
          <CloneDialog
            into={into}
            clone={cloneHere(connection)}
            onCloned={onCloned}
            onClose={close}
          />
        ))
      }
    >
      Clone Repository…
    </MenuItem>
  );
}

export interface WorkspaceContextBarProps {
  readonly connection?: Connection;
  readonly folder?: string;
  readonly workspaces?: readonly WorkspaceOption[];
  readonly repository?: WorkspaceRepository;
  readonly worktree?: WorktreeChoice;
  readonly onSelectFolder?: (folder: string | undefined) => void;
  readonly onPickFolder?: () => void;
}

export function WorkspaceContextBar({
  connection,
  folder,
  workspaces = [],
  repository,
  worktree,
  onSelectFolder,
  onPickFolder,
}: WorkspaceContextBarProps): ReactElement {
  const currentWorkspace =
    folder === undefined ? undefined : workspaces.find((entry) => entry.path === folder);
  const workspaceName = currentWorkspace?.name ?? folderBasename(folder) ?? "Home";
  const recentFolders = workspaces.filter((entry) => entry.path !== folder && entry.exists);

  const beside = folder ?? workspaces[0]?.path;
  const cloneFolder = beside === undefined ? undefined : parentPathHint(beside);

  const workspaceItems = recentFolders.map((entry) => (
    <MenuRadioItem
      key={entry.path}
      value={entry.path}
      icon="folder"
      meta={parentPathHint(entry.path)}
    >
      <span title={entry.path}>{entry.name}</span>
    </MenuRadioItem>
  ));

  return (
    <div {...props(contextBarStyles.row)}>
      {hostsBridge() !== undefined && <MachineMenu connection={connection} size="sm" />}
      <Menu>
        <MenuTrigger
          render={
            <ContextChipButton size="sm" icon="folder" label="Workspace" value={workspaceName} />
          }
        />
        <MenuContent
          side="bottom"
          footer={
            onPickFolder === undefined ? undefined : (
              <>
                <MenuItem icon="folder-add" onClick={onPickFolder}>
                  Open Folder…
                </MenuItem>
                {connection !== undefined && (
                  <CloneItem
                    connection={connection}
                    into={cloneFolder}
                    onCloned={(path) => onSelectFolder?.(path)}
                  />
                )}
              </>
            )
          }
          xstyle={contextBarStyles.menu}
        >
          <MenuRadioGroup
            value={folder ?? "home"}
            onValueChange={(value) => {
              if (value === "home") {
                onSelectFolder?.(undefined);
                return;
              }
              if (value !== folder) onSelectFolder?.(value);
            }}
          >
            <MenuRadioItem value="home" icon="folder">
              Home
            </MenuRadioItem>
            {folder !== undefined && (
              <MenuRadioItem value={folder} icon="folder">
                <span title={folder}>{workspaceName}</span>
              </MenuRadioItem>
            )}
            {workspaceItems.length > 0 && (
              <MenuGroup>
                <MenuGroupLabel>Recent Workspaces</MenuGroupLabel>
                {workspaceItems.slice(0, INLINE_WORKSPACES)}
              </MenuGroup>
            )}
            {workspaceItems.length > INLINE_WORKSPACES && (
              <MenuSub>
                <MenuSubTrigger icon="folder">More Workspaces</MenuSubTrigger>
                <MenuSubContent>{workspaceItems.slice(INLINE_WORKSPACES)}</MenuSubContent>
              </MenuSub>
            )}
          </MenuRadioGroup>
        </MenuContent>
      </Menu>
      {folder !== undefined && (
        <BranchMenu
          connection={connection}
          repository={repository}
          size="sm"
          {...(worktree === undefined ? {} : { choice: worktree })}
        />
      )}
    </div>
  );
}

export function ComposerFooterBar({
  connection,
  repository,
  context,
}: {
  readonly connection?: Connection;
  readonly repository: WorkspaceRepository | undefined;
  readonly context?: ChatContext;
}): ReactElement {
  return (
    <div data-composer-footer="" {...props(text.smRelaxed, contextBarStyles.footer)}>
      <BranchMenu connection={connection} repository={repository} size="xs" />
      <MachineMenu connection={connection} size="xs" />
      {context !== undefined && <ContextMeter context={context} />}
    </div>
  );
}
