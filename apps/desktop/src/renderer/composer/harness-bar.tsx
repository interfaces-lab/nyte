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
import { Toggle } from "@nyte-ai/ui/toggle";
import { props } from "@stylexjs/stylex";
import { use } from "react";
import type { ReactElement } from "react";
import { keepShown, ScrollStrip } from "../shared/scroll-strip.tsx";
import { ManageProviders } from "../models/picker.tsx";
import { providerIcon } from "../models/picker-state.ts";
import type { Answerer } from "./harness.ts";
import { harnessBarStyles as styles } from "./harness-bar.stylex.ts";

interface Group {
  readonly kind: "harness" | "acp";
  readonly label: string;
}

const GROUPS: readonly Group[] = [
  { kind: "harness", label: "Harnesses" },
  { kind: "acp", label: "Agents" },
];

function answererKey(answerer: Answerer): string {
  return answerer.kind === "chat" || answerer.kind === "code"
    ? answerer.kind
    : answerer.provider.id;
}

export interface HarnessBarProps {
  readonly answerer: Answerer;
  readonly host: string;
  readonly agents: readonly ModelsProvider[];
  readonly off: readonly string[];
  readonly needsProvider?: boolean;
  readonly disabled?: boolean;
  readonly onSelect: (answerer: Answerer) => void;
  readonly onSwitch: (provider: string, enabled: boolean) => void;
}

export function HarnessBar({
  answerer,
  host,
  agents,
  off,
  needsProvider = false,
  disabled = false,
  onSelect,
  onSwitch,
}: HarnessBarProps): ReactElement {
  const manageProviders = use(ManageProviders);
  const selected = answererKey(answerer);
  const shown = GROUPS.map((group) => ({
    group,
    on: agents.filter((provider) => provider.kind === group.kind && !off.includes(provider.id)),
  })).filter(({ on }) => on.length > 0);

  const toggle = (next: Answerer, label: string, icon: Parameters<typeof Toggle>[0]["icon"]) => {
    const own = next.kind === "chat" || next.kind === "code";

    return (
      <Toggle
        key={answererKey(next)}
        ref={answererKey(next) === selected ? keepShown : undefined}
        size="sm"
        icon={icon}
        disabled={disabled}
        title={own ? (needsProvider ? "Add a model provider first" : label) : undefined}
        pressed={answererKey(next) === selected}
        onPressedChange={(pressed) => {
          if (pressed) onSelect(next);
        }}
      >
        {own ? <span {...props(styles.label)}>{label}</span> : label}
      </Toggle>
    );
  };

  return (
    <div {...props(styles.row)}>
      <div role="group" aria-label="Answered By" {...props(styles.group)}>
        {toggle({ kind: "chat" }, "Chat", "bubble")}
        {toggle({ kind: "code" }, host, "laptop")}
        {shown.length > 0 && (
          <>
            <span aria-hidden="true" {...props(styles.divider)} />
            <ScrollStrip>
              {shown.map(({ group, on }) => (
                <div
                  key={group.kind}
                  role="group"
                  aria-label={group.label}
                  {...props(styles.group)}
                >
                  {on.map((provider) =>
                    toggle(
                      { kind: group.kind, provider },
                      provider.name,
                      providerIcon(provider.id),
                    ),
                  )}
                </div>
              ))}
            </ScrollStrip>
          </>
        )}
      </div>
      {(agents.length > 0 || manageProviders !== undefined) && (
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="sm"
                iconOnly
                icon="plus"
                aria-label="Harnesses and Agents"
                disabled={disabled}
              />
            }
          />
          <MenuContent side="bottom" align="start">
            {GROUPS.map((group) => {
              const listed = agents.filter((provider) => provider.kind === group.kind);

              return (
                listed.length > 0 && (
                  <MenuGroup key={group.kind}>
                    <MenuGroupLabel>{group.label}</MenuGroupLabel>
                    {listed.map((provider) => (
                      <MenuSwitchItem
                        key={provider.id}
                        icon={providerIcon(provider.id)}
                        closeOnClick={false}
                        checked={!off.includes(provider.id)}
                        onCheckedChange={(checked) => onSwitch(provider.id, checked)}
                      >
                        {provider.name}
                      </MenuSwitchItem>
                    ))}
                  </MenuGroup>
                )
              );
            })}
            {agents.length > 0 && manageProviders !== undefined && <MenuSeparator />}
            {manageProviders !== undefined && (
              <MenuItem icon="plus" onClick={manageProviders}>
                Set Up Provider…
              </MenuItem>
            )}
          </MenuContent>
        </Menu>
      )}
    </div>
  );
}
