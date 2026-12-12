import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import type { BrowserShieldChange, BrowserSurfaceState } from "../../shared/browser-contract.ts";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuSeparator,
  MenuSwitchItem,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { browserBridge } from "./browser-bridge.ts";

const styles = create({
  badge: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1,
    fontSize: type.fontCode,
    lineHeight: type.leadingCode,
    fontFamily: type.fontMono,
    fontVariantNumeric: "tabular-nums",
  },
  off: { color: role.contentTertiary },
  menu: { minWidth: 260 },
});

interface ShieldMenuProps {
  readonly surface: string;
  readonly state: BrowserSurfaceState;
  readonly onChanged: () => void;
}

export function ShieldMenu({ surface, state, onChanged }: ShieldMenuProps): ReactElement {
  const blockAds = state.blocking !== "off";
  const host = URL.parse(state.url)?.hostname ?? "";
  const unavailable = state.blocking === "unavailable";
  const active = state.blocking === "on";

  const change = (shield: BrowserShieldChange): void => {
    void browserBridge()
      ?.shield({ surface, change: shield })
      .then(onChanged, () => undefined);
  };

  const summary = unavailable
    ? "No filter lists in this build"
    : state.blocking === "off"
      ? "Blocking off everywhere"
      : state.blocking === "paused"
        ? `Paused for ${host}`
        : `${String(state.blocked)} blocked on this page`;

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button aria-haspopup="menu" title={summary}>
            <span {...props(styles.badge, !active && styles.off)}>
              <Icon name="shield" size="xs" />
              {active ? String(state.blocked) : state.blocking === "paused" ? "paused" : "off"}
            </span>
          </Button>
        }
      />
      <MenuContent align="end" xstyle={styles.menu}>
        <MenuGroup>
          <MenuGroupLabel>{summary}</MenuGroupLabel>
          <MenuSwitchItem
            checked={active}
            disabled={!blockAds || unavailable || host === ""}
            onCheckedChange={(block) => change({ kind: "host", block })}
          >
            Block on {host || "This Page"}
          </MenuSwitchItem>
        </MenuGroup>
        <MenuSeparator />
        <MenuSwitchItem
          checked={blockAds}
          disabled={unavailable}
          onCheckedChange={(block) => change({ kind: "everywhere", block })}
        >
          Block Ads and Trackers
        </MenuSwitchItem>
      </MenuContent>
    </Menu>
  );
}
