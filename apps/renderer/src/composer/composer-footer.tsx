import type { WorkspaceBranch, WorkspaceRepository } from "@nyte-ai/sdk/server";
import { control, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { isDesktopShell } from "../lib/shell-bridge.ts";
import { BranchSegment } from "./branch-segment.tsx";
import { EnvironmentMenu } from "./environment-menu.tsx";

const styles = create({
  footer: {
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    minWidth: 0,
    boxSizing: "content-box",
    height: control.heightXs,
    paddingBlock: space.s0_5,
    paddingInline: space.s1,
    borderBlockWidth: space.px,
    borderBlockStyle: "solid",
    borderBlockColor: "transparent",
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingBase,
  },
});

export interface ComposerFooterProps {
  readonly active?: boolean;
  readonly folder?: string;
  readonly repository?: WorkspaceRepository;
  readonly branches?: readonly WorkspaceBranch[];
  readonly branchesLoading?: boolean;
  readonly branchesError?: string;
  readonly branchSwitchable?: boolean;
  readonly showEnvironment?: boolean;
  readonly environmentLabel?: string;
  readonly onLoadBranches?: () => Promise<readonly WorkspaceBranch[]>;
  readonly onCheckoutBranch?: (name: string) => void | Promise<unknown>;
  readonly onCreateBranch?: (name: string) => void | Promise<unknown>;
  readonly onOpenServerSettings?: () => void;
}

export function ComposerFooter({
  active = false,
  folder,
  repository,
  branches,
  branchesLoading,
  branchesError,
  branchSwitchable = true,
  showEnvironment = isDesktopShell(),
  environmentLabel,
  onLoadBranches,
  onCheckoutBranch,
  onCreateBranch,
  onOpenServerSettings,
}: ComposerFooterProps): ReactElement {
  return (
    <div data-composer-footer="" {...props(styles.footer)}>
      {folder !== undefined && (
        <BranchSegment
          repository={repository}
          branches={branches}
          branchesLoading={branchesLoading}
          branchesError={branchesError}
          switchable={branchSwitchable}
          size="xs"
          onLoadBranches={onLoadBranches}
          onCheckoutBranch={onCheckoutBranch}
          onCreateBranch={onCreateBranch}
        />
      )}
      {showEnvironment && (
        <EnvironmentMenu
          active={active}
          size="xs"
          label={environmentLabel}
          onOpenServerSettings={onOpenServerSettings}
        />
      )}
    </div>
  );
}
