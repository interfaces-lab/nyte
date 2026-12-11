import { Icon } from "@nyte-ai/ui/icon";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { Row } from "@nyte-ai/ui/row";
import { intent } from "@nyte-ai/ui/surface-theme";
import { Toggle } from "@nyte-ai/ui/toggle";
import { props } from "@stylexjs/stylex";
import { useRef } from "react";
import type { ReactElement, RefObject } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { chatListStyles as styles } from "./chat-list.stylex.ts";

export type AccountState =
  | {
      readonly kind: "ready";
      readonly account: {
        readonly login: string;
        readonly avatarUrl?: string;
      };
    }
  | { readonly kind: "signed_out" }
  | { readonly kind: "cli_missing" }
  | { readonly kind: "signing_in" }
  | { readonly kind: "unavailable" };

export type UpdateState =
  | { readonly kind: "idle" }
  | { readonly kind: "downloading" }
  | { readonly kind: "ready" }
  | { readonly kind: "installing" }
  | { readonly kind: "failed" };

export function updateLabel(state: UpdateState): string {
  switch (state.kind) {
    case "idle":
      return "Check for Updates…";
    case "downloading":
      return "Downloading Update…";
    case "ready":
      return "Restart to Update…";
    case "installing":
      return "Restarting…";
    case "failed":
      return "Update Available…";
    default: {
      const _exhaustive: never = state;

      return _exhaustive;
    }
  }
}

function openExternalUrl(url: string, handler?: (target: string) => void): void {
  if (handler !== undefined) {
    handler(url);

    return;
  }
  void getShellBridge().openExternal(url).catch(() => undefined);
}

function GitHubGroup({
  state,
  busy,
  onSignIn,
  onOpenProfile,
  onOpenExternal,
}: {
  readonly state: AccountState;
  readonly busy: boolean;
  readonly onSignIn?: () => void;
  readonly onOpenProfile: () => void;
  readonly onOpenExternal?: (url: string) => void;
}): ReactElement {
  const item = (label: string, onClick: () => void) => (
    <MenuItem icon="github" disabled={busy} variant="quiet" onClick={onClick}>
      {label}
    </MenuItem>
  );

  return (
    <MenuGroup>
      <MenuGroupLabel>GitHub</MenuGroupLabel>
      {state.kind === "ready"
        ? item(state.account.login, onOpenProfile)
        : state.kind === "signed_out"
          ? item("Sign In to GitHub…", () => {
              onSignIn?.();
              onOpenProfile();
            })
          : state.kind === "cli_missing"
            ? item("Install GitHub CLI", () =>
                openExternalUrl("https://cli.github.com", onOpenExternal),
              )
            : state.kind === "signing_in"
              ? item("Finish GitHub Sign-In…", onOpenProfile)
              : item("GitHub…", onOpenProfile)}
    </MenuGroup>
  );
}

export interface AccountFooterProps {
  readonly account?: AccountState;
  readonly accountBusy?: boolean;
  readonly machineName?: string;
  readonly updateState?: UpdateState;
  readonly settingsOpen?: boolean;
  readonly mac?: boolean;
  readonly onCheckForUpdates?: () => void;
  readonly onSignInGitHub?: () => void;
  readonly onOpenSettings?: (section?: string) => void;
  readonly onCloseSettings?: () => void;
  readonly onOpenExternal?: (url: string) => void;
}

export function AccountFooter({
  account,
  accountBusy = false,
  machineName,
  updateState,
  settingsOpen = false,
  mac: macProp,
  onCheckForUpdates,
  onSignInGitHub,
  onOpenSettings,
  onCloseSettings,
  onOpenExternal,
}: AccountFooterProps): ReactElement {
  const anchor = useRef<HTMLDivElement>(null);
  const mac = macProp ?? getShellBridge().platform === "darwin";

  return (
    <div {...props(styles.footer)}>
      <div ref={anchor} {...props(styles.footerRow)}>
        <AccountFooterMenu
          account={account}
          accountBusy={accountBusy}
          machineName={machineName}
          updateState={updateState}
          anchor={anchor}
          onCheckForUpdates={onCheckForUpdates}
          onSignInGitHub={onSignInGitHub}
          onOpenProfile={() => onOpenSettings?.("profile")}
          onOpenExternal={onOpenExternal}
        />
        <Toggle
          iconOnly
          icon="settings"
          aria-label="Settings"
          aria-keyshortcuts={mac ? "Meta+," : "Control+,"}
          pressed={settingsOpen}
          onPressedChange={(pressed) =>
            pressed ? onOpenSettings?.() : onCloseSettings?.()
          }
        />
      </div>
    </div>
  );
}

export interface AccountFooterMenuProps {
  readonly account: AccountState | undefined;
  readonly accountBusy?: boolean;
  readonly machineName?: string;
  readonly updateState?: UpdateState;
  readonly anchor: RefObject<HTMLDivElement | null>;
  readonly onCheckForUpdates?: () => void;
  readonly onSignInGitHub?: () => void;
  readonly onOpenProfile: () => void;
  readonly onOpenExternal?: (url: string) => void;
}

export function AccountFooterMenu({
  account,
  accountBusy = false,
  machineName,
  updateState,
  anchor,
  onCheckForUpdates,
  onSignInGitHub,
  onOpenProfile,
  onOpenExternal,
}: AccountFooterMenuProps): ReactElement {
  const update = updateState ?? { kind: "idle" };
  const busy = update.kind === "downloading" || update.kind === "installing";
  const attention = update.kind !== "idle" && !busy;
  const signedIn = account?.kind === "ready" ? account.account : undefined;

  return (
    <Menu highlightItemOnHover={false}>
      <Row interactive xstyle={[styles.navRow, styles.accountButton]}>
        <MenuTrigger
          render={
            <Row.Primary aria-busy={accountBusy || undefined}>
              <Row.Leading xstyle={styles.avatarSlot}>
                {signedIn?.avatarUrl !== undefined ? (
                  <img alt="" src={signedIn.avatarUrl} {...props(styles.avatar)} />
                ) : (
                  <Icon name={signedIn === undefined ? "laptop" : "user"} size="sm" />
                )}
              </Row.Leading>
              <Row.Label xstyle={styles.accountLabel}>
                <span {...props(styles.accountName)}>
                  {signedIn?.login ?? machineName ?? "Profile"}
                </span>
                {attention && (
                  <span
                    {...props(styles.updateDot, update.kind === "failed" && intent.danger)}
                    aria-hidden="true"
                  />
                )}
              </Row.Label>
            </Row.Primary>
          }
        />
      </Row>
      <MenuContent side="top" align="start" anchor={anchor} sideOffset={4} matchAnchorWidth>
        {onCheckForUpdates !== undefined && (
          <>
            <MenuItem
              layout="plain"
              disabled={busy}
              variant={update.kind === "failed" ? "danger" : "quiet"}
              onClick={onCheckForUpdates}
            >
              {updateLabel(update)}
            </MenuItem>
            <MenuSeparator inset />
          </>
        )}
        {account !== undefined && (
          <>
            <GitHubGroup
              state={account}
              busy={accountBusy}
              onSignIn={onSignInGitHub}
              onOpenProfile={onOpenProfile}
              onOpenExternal={onOpenExternal}
            />
            <MenuSeparator inset />
          </>
        )}
        <MenuItem
          icon="bubble-heart"
          variant="quiet"
          onClick={() =>
            openExternalUrl(
              "https://github.com/interfaces-lab/nyte/issues/new/choose",
              onOpenExternal,
            )
          }
        >
          Give Feedback
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
