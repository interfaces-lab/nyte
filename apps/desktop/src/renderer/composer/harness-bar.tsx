import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuSwitchItem,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { Toggle } from "@nyte-ai/ui/toggle";
import { props } from "@stylexjs/stylex";
import { use, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { ManageProviders } from "../models/picker.tsx";
import { providerIcon } from "../models/picker-state.ts";
import { pinnedHarnesses } from "./harness.ts";
import type { Answerer } from "./harness.ts";
import { harnessBarStyles as styles } from "./harness-bar.stylex.ts";

function answererKey(answerer: Answerer): string {
  return answerer.kind === "harness" ? answerer.provider.id : answerer.kind;
}

function setPinned(provider: string, pinned: boolean): void {
  const current = pinnedHarnesses.get();

  pinnedHarnesses.set(
    pinned ? [...current, provider] : current.filter((entry) => entry !== provider),
  );
}

export interface HarnessBarProps {
  readonly answerer: Answerer;
  /** The harnesses this host has, as the engine found them when it started. */
  readonly harnesses: readonly ModelsProvider[];
  readonly disabled?: boolean;
  readonly onSelect: (answerer: Answerer) => void;
}

/**
 * Chat and Code, then the pinned harnesses, then more. Picking a harness by name in more
 * selects it once; its switch pins it to the row.
 */
export function HarnessBar({
  answerer,
  harnesses,
  disabled = false,
  onSelect,
}: HarnessBarProps): ReactElement {
  const pinned = useSyncExternalStore(
    pinnedHarnesses.subscribe,
    pinnedHarnesses.get,
    pinnedHarnesses.get,
  );
  const manageProviders = use(ManageProviders);
  const selected = answererKey(answerer);
  const shown = harnesses.filter(
    (provider) => pinned.includes(provider.id) || provider.id === selected,
  );

  const choice = (next: Answerer, label: string, icon: Parameters<typeof Toggle>[0]["icon"]) => (
    <Toggle
      key={answererKey(next)}
      size="sm"
      icon={icon}
      disabled={disabled}
      pressed={answererKey(next) === selected}
      onPressedChange={(pressed) => {
        if (pressed) onSelect(next);
      }}
    >
      {label}
    </Toggle>
  );

  return (
    <div {...props(styles.row)}>
      <div role="group" aria-label="Answered By" {...props(styles.group)}>
        {choice({ kind: "chat" }, "Chat", "bubble")}
        {choice({ kind: "code" }, "Code", "console")}
        {shown.length > 0 && <span aria-hidden="true" {...props(styles.divider)} />}
        {shown.map((provider) =>
          choice({ kind: "harness", provider }, provider.name, providerIcon(provider.id)),
        )}
      </div>
      {(harnesses.length > 0 || manageProviders !== undefined) && (
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="sm"
                iconOnly
                icon="more-horizontal"
                aria-label="More Harnesses"
                disabled={disabled}
              />
            }
          />
          <MenuContent side="bottom" align="start" xstyle={styles.menu}>
            {harnesses.map((provider) => (
              <div key={provider.id} {...props(styles.harness)}>
                <MenuItem
                  icon={providerIcon(provider.id)}
                  xstyle={styles.pick}
                  onClick={() => onSelect({ kind: "harness", provider })}
                >
                  {provider.name}
                </MenuItem>
                <MenuSwitchItem
                  layout="plain"
                  aria-label={`Keep ${provider.name} in the Row`}
                  checked={pinned.includes(provider.id)}
                  onCheckedChange={(checked) => setPinned(provider.id, checked)}
                  xstyle={styles.pin}
                />
              </div>
            ))}
            {manageProviders !== undefined && (
              <>
                {harnesses.length > 0 && <MenuSeparator />}
                <MenuItem icon="plus" onClick={manageProviders}>
                  Set Up a Harness…
                </MenuItem>
              </>
            )}
          </MenuContent>
        </Menu>
      )}
    </div>
  );
}
