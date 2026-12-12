import type { WorkspaceRepository, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import type { ButtonProps } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import type { GlyphSize, IconName } from "@nyte-ai/ui/icon";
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
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { folderBasename } from "../lib/format.ts";
import { useCopyConfirmation } from "../lib/use-copy-confirmation.ts";
import { contextBarStyles } from "./context-bar.stylex.ts";

const INLINE_WORKSPACES = 5;

export type ContextBarSize = "xs" | "md";

const CHIP_ICON_SIZE: Readonly<Record<ContextBarSize, GlyphSize>> = { xs: "xs", md: "md" };
const CHIP_CHEVRON_SIZE: Readonly<Record<ContextBarSize, GlyphSize>> = { xs: "2xs", md: "xs" };

export type WorkspaceOption = Pick<WorkspacesWorkspace, "path" | "name" | "exists">;

function parentPathHint(path: string): string | undefined {
  const trimmed = path.replaceAll(/[/\\]+$/gu, "");
  const index = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (index <= 0) return undefined;
  return trimmed.slice(0, index);
}

function repositoryBranchLabel(repository: WorkspaceRepository | undefined): string | undefined {
  if (repository === undefined) return undefined;
  if (repository.branch !== undefined) return repository.branch;
  if (repository.head !== undefined) return `Detached ${repository.head.slice(0, 7)}`;
  return undefined;
}

function ContextChipButton({
  size,
  icon,
  value,
  chevron = true,
  ...rest
}: Omit<
  ButtonProps,
  "size" | "variant" | "icon" | "iconOnly" | "pill" | "children" | "aria-label" | "xstyle"
> & {
  readonly size: ContextBarSize;
  readonly icon?: IconName;
  readonly value: string;
  readonly chevron?: boolean;
}): ReactElement {
  return (
    <Button
      variant="ghost"
      size={size}
      xstyle={[contextBarStyles.controlLayout, size === "xs" && contextBarStyles.footerLayout]}
      {...rest}
    >
      {icon !== undefined && (
        <span {...props(contextBarStyles.icon)}>
          <Icon name={icon} size={CHIP_ICON_SIZE[size]} />
        </span>
      )}
      <span {...props(truncate, contextBarStyles.text)}>{value}</span>
      {chevron && (
        <span {...props(contextBarStyles.icon, size === "xs" && contextBarStyles.footerChevron)}>
          <Icon name="chevron-down" size={CHIP_CHEVRON_SIZE[size]} />
        </span>
      )}
    </Button>
  );
}

function BranchChip({
  repository,
  size,
}: {
  readonly repository: WorkspaceRepository | undefined;
  readonly size: ContextBarSize;
}): ReactElement | null {
  const label = repositoryBranchLabel(repository);
  const confirmation = useCopyConfirmation();

  if (label === undefined) return null;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ContextChipButton
            size={size}
            icon="git-branch"
            value={label}
            chevron={false}
            onClick={() => confirmation.copy(label)}
          />
        }
      />
      <TooltipContent side="top" xstyle={contextBarStyles.hint}>
        <div {...props(text.base, contextBarStyles.hintHeading)}>
          {confirmation.copied ? "Copied" : "Copy Branch Name"}
        </div>
        <div {...props(text.sm, contextBarStyles.hintValue, truncate, contextBarStyles.text)}>
          {label}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

function MachineMenu({ size }: { readonly size: ContextBarSize }): ReactElement {
  return (
    <Menu>
      <MenuTrigger render={<ContextChipButton size={size} icon="laptop" value="This Mac" />} />
      <MenuContent side="top" xstyle={contextBarStyles.menu}>
        <MenuRadioGroup value="this-mac">
          <MenuRadioItem value="this-mac" icon="laptop">
            This Mac
          </MenuRadioItem>
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

export interface WorkspaceContextBarProps {
  readonly folder?: string;
  readonly workspaces?: readonly WorkspaceOption[];
  readonly repository?: WorkspaceRepository;
  readonly onSelectFolder?: (folder: string | undefined) => void;
  readonly onPickFolder?: () => void;
}

export function WorkspaceContextBar({
  folder,
  workspaces = [],
  repository,
  onSelectFolder,
  onPickFolder,
}: WorkspaceContextBarProps): ReactElement {
  const currentWorkspace =
    folder === undefined ? undefined : workspaces.find((entry) => entry.path === folder);
  const workspaceName = currentWorkspace?.name ?? folderBasename(folder) ?? "Home";
  const recentFolders = workspaces.filter((entry) => entry.path !== folder && entry.exists);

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
      <Menu>
        <MenuTrigger render={<ContextChipButton size="md" value={workspaceName} />} />
        <MenuContent
          side="top"
          footer={
            onPickFolder === undefined ? undefined : (
              <MenuItem icon="folder-add" onClick={onPickFolder}>
                Open Folder…
              </MenuItem>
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
      {folder !== undefined && <BranchChip repository={repository} size="md" />}
      <MachineMenu size="md" />
    </div>
  );
}

export function ComposerFooterBar({
  repository,
}: {
  readonly repository: WorkspaceRepository | undefined;
}): ReactElement {
  return (
    <div data-composer-footer="" {...props(contextBarStyles.footer)}>
      <BranchChip repository={repository} size="xs" />
      <MachineMenu size="xs" />
    </div>
  );
}
