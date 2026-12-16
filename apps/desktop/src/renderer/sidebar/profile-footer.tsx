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
import { Toggle } from "@nyte-ai/ui/toggle";
import { props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { sidebarStyles as styles } from "./sidebar.stylex.ts";

const FEEDBACK_URL = "https://github.com/interfaces-lab/nyte/issues/new/choose";

export type ProfileAccount =
  | {
      readonly kind: "signed_in";
      readonly login: string;
      readonly avatarUrl?: string;
    }
  | { readonly kind: "signed_out" }
  | { readonly kind: "cli_missing" };

function GitHubGroup({
  account,
  onOpenExternal,
}: {
  readonly account: ProfileAccount;
  readonly onOpenExternal: (url: string) => void;
}): ReactElement {
  const item = (label: string, url: string) => (
    <MenuItem icon="github" variant="quiet" onClick={() => onOpenExternal(url)}>
      {label}
    </MenuItem>
  );

  return (
    <MenuGroup>
      <MenuGroupLabel>GitHub</MenuGroupLabel>
      {account.kind === "signed_in"
        ? item(account.login, `https://github.com/${account.login}`)
        : account.kind === "signed_out"
          ? item("Sign In to GitHub…", "https://cli.github.com/manual/gh_auth_login")
          : item("Install GitHub CLI", "https://cli.github.com")}
    </MenuGroup>
  );
}

export interface ProfileFooterProps {
  /** The GitHub CLI's account on the server's machine; absent until the server has said. */
  readonly account?: ProfileAccount;
  /** The server's machine, which names the footer when no account is signed in. */
  readonly machineName?: string;
  readonly settingsOpen?: boolean;
  readonly mac: boolean;
  readonly onOpenSettings?: () => void;
  readonly onCheckForUpdates: () => void;
  readonly onOpenExternal: (url: string) => void;
}

export function ProfileFooter({
  account,
  machineName,
  settingsOpen = false,
  mac,
  onOpenSettings,
  onCheckForUpdates,
  onOpenExternal,
}: ProfileFooterProps): ReactElement {
  const anchorRef = useRef<HTMLDivElement>(null);
  const [brokenAvatar, setBrokenAvatar] = useState<string>();
  const signedIn = account?.kind === "signed_in" ? account : undefined;
  const displayLabel = signedIn?.login ?? machineName ?? (mac ? "This Mac" : "This Computer");

  return (
    <div {...props(styles.footer)}>
      <div ref={anchorRef} {...props(styles.footerRow)}>
        <Menu highlightItemOnHover={false}>
          <Row interactive xstyle={[styles.navRow, styles.accountButton]}>
            <MenuTrigger
              render={
                <Row.Primary>
                  <Row.Leading xstyle={styles.avatarSlot}>
                    {signedIn?.avatarUrl !== undefined && signedIn.avatarUrl !== brokenAvatar ? (
                      <img
                        alt=""
                        src={signedIn.avatarUrl}
                        onError={() => setBrokenAvatar(signedIn.avatarUrl)}
                        {...props(styles.avatar)}
                      />
                    ) : (
                      <Icon name={signedIn === undefined ? "laptop" : "user"} size="sm" />
                    )}
                  </Row.Leading>
                  <Row.Label xstyle={styles.accountLabel}>
                    <span {...props(styles.accountName)}>{displayLabel}</span>
                  </Row.Label>
                </Row.Primary>
              }
            />
          </Row>
          <MenuContent side="top" align="start" anchor={anchorRef} sideOffset={4} matchAnchorWidth>
            <MenuItem layout="plain" variant="quiet" onClick={onCheckForUpdates}>
              Check for Updates…
            </MenuItem>
            <MenuSeparator inset />
            {account !== undefined && (
              <>
                <GitHubGroup account={account} onOpenExternal={onOpenExternal} />
                <MenuSeparator inset />
              </>
            )}
            <MenuItem
              icon="bubble-heart"
              variant="quiet"
              onClick={() => onOpenExternal(FEEDBACK_URL)}
            >
              Give Feedback
            </MenuItem>
          </MenuContent>
        </Menu>
        <Toggle
          iconOnly
          icon="settings"
          aria-label="Settings"
          data-sidebar-return
          aria-keyshortcuts={mac ? "Meta+," : "Control+,"}
          pressed={settingsOpen}
          onPressedChange={() => onOpenSettings?.()}
        />
      </div>
    </div>
  );
}
