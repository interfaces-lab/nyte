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
import { useRouter } from "@tanstack/react-router";
import type { GitHubAccountState } from "@nyte-ai/sdk";
import { useRef } from "react";
import type { ReactElement, RefObject } from "react";
import { clientActionAriaShortcut, clientActions } from "../contract/client-actions.ts";
import { nyte } from "../contract/nyte.ts";
import { openExternal } from "../lib/open-external.ts";
import { useUpdateState } from "../data/host.ts";
import { updateLabel } from "../contract/update-label.ts";
import { firstSettingsSection } from "../settings-sections/sections.ts";
import { closeSettings } from "../settings-sections/return.ts";
import type { SettingsSection } from "../settings-sections/sections.ts";
import { useSettingsOpen } from "../tabs/use-settings-open.ts";
import { useGitHubAccountState, useGitHubAuth } from "../account/github-account.ts";
import { chatListStyles as styles } from "./chat-list.stylex.ts";

const FEEDBACK_URL = "https://github.com/interfaces-lab/nyte/issues/new/choose";

const INSTALL_GITHUB_CLI_URL = "https://cli.github.com";

function GitHubGroup({
  state,
  github: { auth, busy },
  onOpenProfile,
}: {
  readonly state: GitHubAccountState;
  readonly github: ReturnType<typeof useGitHubAuth>;
  readonly onOpenProfile: () => void;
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
              auth.mutate("signIn");
              onOpenProfile();
            })
          : state.kind === "cli_missing"
            ? item("Install GitHub CLI", () => openExternal(INSTALL_GITHUB_CLI_URL))
            : state.kind === "signing_in"
              ? item("Finish GitHub Sign-In…", onOpenProfile)
              : item("GitHub…", onOpenProfile)}
    </MenuGroup>
  );
}

export function AccountFooter(): ReactElement {
  const router = useRouter();
  const account = useGitHubAccountState().data ?? undefined;
  const settingsOpen = useSettingsOpen();
  const anchor = useRef<HTMLDivElement>(null);

  const openSettings = (section: SettingsSection): void => {
    const replace = router.state.matches.some((match) => match.routeId === "/settings/$section");
    void router.navigate({ to: "/settings/$section", params: { section }, replace });
  };

  return (
    <div {...props(styles.footer)}>
      <div ref={anchor} {...props(styles.footerRow)}>
        <AccountFooterMenu
          account={account}
          anchor={anchor}
          onOpenProfile={() => openSettings("profile")}
        />
        <Toggle
          iconOnly
          icon="settings"
          aria-label="Settings"
          aria-keyshortcuts={clientActionAriaShortcut(
            clientActions.settings,
            nyte.platform === "darwin",
          )}
          pressed={settingsOpen}
          onPressedChange={(pressed) =>
            pressed ? openSettings(firstSettingsSection()) : closeSettings(router)
          }
        />
      </div>
    </div>
  );
}

export function AccountFooterMenu({
  account,
  anchor,
  onOpenProfile,
}: {
  readonly account: GitHubAccountState | undefined;
  readonly anchor: RefObject<HTMLDivElement | null>;
  readonly onOpenProfile: () => void;
}): ReactElement {
  const github = useGitHubAuth();
  const update = useUpdateState().data ?? { kind: "idle" };
  const busy = update.kind === "downloading" || update.kind === "installing";
  const attention = update.kind !== "idle" && !busy;
  const signedIn = account?.kind === "ready" ? account.account : undefined;

  return (
    <Menu highlightItemOnHover={false}>
      <MenuTrigger
        render={
          <Row
            variant="nav"
            aria-busy={github.busy || undefined}
            xstyle={[styles.navRow, styles.accountButton]}
          >
            <Row.Leading xstyle={styles.avatarSlot}>
              {signedIn?.avatarUrl !== undefined ? (
                <img alt="" src={signedIn.avatarUrl} {...props(styles.avatar)} />
              ) : (
                <Icon name={signedIn === undefined ? "laptop" : "user"} size="sm" />
              )}
            </Row.Leading>
            <Row.Label xstyle={styles.accountLabel}>
              <span {...props(styles.accountName)}>
                {signedIn?.login ?? nyte.machineName ?? "Profile"}
              </span>
              {attention && (
                <span
                  {...props(styles.updateDot, update.kind === "failed" && intent.danger)}
                  aria-hidden="true"
                />
              )}
            </Row.Label>
          </Row>
        }
      />
      <MenuContent side="top" align="start" anchor={anchor} sideOffset={4} matchAnchorWidth>
        {nyte.host.updates !== undefined && (
          <>
            <MenuItem
              layout="plain"
              disabled={busy}
              variant={update.kind === "failed" ? "danger" : "quiet"}
              onClick={() => void nyte.host.updates?.check().catch(() => undefined)}
            >
              {updateLabel(update)}
            </MenuItem>
            <MenuSeparator inset />
          </>
        )}
        {account !== undefined && (
          <>
            <GitHubGroup state={account} github={github} onOpenProfile={onOpenProfile} />
            <MenuSeparator inset />
          </>
        )}
        <MenuItem icon="bubble-heart" variant="quiet" onClick={() => openExternal(FEEDBACK_URL)}>
          Give Feedback
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
