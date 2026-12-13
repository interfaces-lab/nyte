import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuSwitchItem,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { Toggle } from "@nyte-ai/ui/toggle";
import { props } from "@stylexjs/stylex";
import { use, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { ManageProviders } from "../models/picker.tsx";
import { providerIcon } from "../models/picker-state.ts";
import { pinnedAnswerers } from "./harness.ts";
import type { Answerer } from "./harness.ts";
import { harnessBarStyles as styles } from "./harness-bar.stylex.ts";

type Kind = "harness" | "acp";

const GROUPS: Readonly<Record<Kind, { readonly label: string; readonly mark?: string }>> = {
  harness: { label: "Harnesses" },
  acp: { label: "Agents", mark: "ACP" },
};

function answererKey(answerer: Answerer): string {
  return answerer.kind === "chat" || answerer.kind === "code"
    ? answerer.kind
    : answerer.provider.id;
}

export interface HarnessBarProps {
  readonly answerer: Answerer;
  /** The harnesses this host has, as the engine found them when it started. */
  readonly harnesses: readonly ModelsProvider[];
  /** The ACP agents this host has installed and signed in. */
  readonly agents: readonly ModelsProvider[];
  readonly disabled?: boolean;
  readonly onSelect: (answerer: Answerer) => void;
}

/**
 * Chat and Code, then the pinned harnesses, then the pinned ACP agents in a group of their own,
 * then more. Picking one by name in more selects it once; its switch pins it to the row.
 */
export function HarnessBar({
  answerer,
  harnesses,
  agents,
  disabled = false,
  onSelect,
}: HarnessBarProps): ReactElement {
  const pinned = useSyncExternalStore(
    pinnedAnswerers.subscribe,
    pinnedAnswerers.get,
    pinnedAnswerers.get,
  );
  const manageProviders = use(ManageProviders);
  const selected = answererKey(answerer);
  const offered: Readonly<Record<Kind, readonly ModelsProvider[]>> = {
    harness: harnesses,
    acp: agents,
  };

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

  const pinnedGroup = (kind: Kind): ReactElement | null => {
    const listed = offered[kind].filter(
      (provider) => pinned.includes(provider.id) || provider.id === selected,
    );
    const shown =
      answerer.kind === kind && !listed.some((provider) => provider.id === selected)
        ? [...listed, answerer.provider]
        : listed;
    const { label, mark } = GROUPS[kind];

    if (shown.length === 0) return null;

    return (
      <>
        <span aria-hidden="true" {...props(styles.divider)} />
        <div role="group" aria-label={label} {...props(styles.group)}>
          {mark !== undefined && (
            <span
              aria-hidden="true"
              title="Agents reached over the Agent Client Protocol"
              {...props(text.xs, styles.mark)}
            >
              {mark}
            </span>
          )}
          {shown.map((provider) =>
            choice({ kind, provider }, provider.name, providerIcon(provider.id)),
          )}
        </div>
      </>
    );
  };

  const menuGroup = (kind: Kind): ReactElement | null =>
    offered[kind].length === 0 ? null : (
      <MenuGroup>
        <MenuGroupLabel>{GROUPS[kind].label}</MenuGroupLabel>
        {offered[kind].map((provider) => (
          <div key={provider.id} {...props(styles.harness)}>
            <MenuItem
              icon={providerIcon(provider.id)}
              xstyle={styles.pick}
              onClick={() => onSelect({ kind, provider })}
            >
              {provider.name}
            </MenuItem>
            <MenuSwitchItem
              layout="plain"
              aria-label={`Keep ${provider.name} in the Row`}
              checked={pinned.includes(provider.id)}
              onCheckedChange={(checked) =>
                pinnedAnswerers.set(
                  checked
                    ? [...pinned, provider.id]
                    : pinned.filter((entry) => entry !== provider.id),
                )
              }
              xstyle={styles.pin}
            />
          </div>
        ))}
      </MenuGroup>
    );

  const listsAny = harnesses.length > 0 || agents.length > 0;

  return (
    <div {...props(styles.row)}>
      <div role="group" aria-label="Answered By" {...props(styles.group)}>
        {choice({ kind: "chat" }, "Chat", "bubble")}
        {choice({ kind: "code" }, "Code", "console")}
        {pinnedGroup("harness")}
        {pinnedGroup("acp")}
      </div>
      {(listsAny || manageProviders !== undefined) && (
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="sm"
                iconOnly
                icon="more-horizontal"
                aria-label="More Harnesses and Agents"
                disabled={disabled}
              />
            }
          />
          <MenuContent side="bottom" align="start" xstyle={styles.menu}>
            {menuGroup("harness")}
            {menuGroup("acp")}
            {manageProviders !== undefined && (
              <>
                {listsAny && <MenuSeparator />}
                <MenuItem icon="plus" onClick={manageProviders}>
                  Set Up Harnesses and Agents…
                </MenuItem>
              </>
            )}
          </MenuContent>
        </Menu>
      )}
    </div>
  );
}
