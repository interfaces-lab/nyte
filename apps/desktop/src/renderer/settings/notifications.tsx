import type { Connection } from "@nyte-ai/sdk/connect";
import type { SettingsSetting } from "@nyte-ai/sdk/server";
import { settingValue } from "@nyte-ai/sdk/view";
import type { ReactElement } from "react";
import { SettingsSection, SettingsSwitchRow } from "./rows.tsx";
import { chosenValues, useSettingChanges } from "./server-settings.tsx";
import type { SettingChange } from "./server-settings.tsx";

const WHEN = [
  { value: "waiting", label: "Chat needs attention", legacy: "notifications.waiting" },
  { value: "failed", label: "Chat fails", legacy: "notifications.failed" },
  { value: "done", label: "Chat finishes", legacy: "notifications.done" },
] as const;

const ENABLED = "notifications.enabled";

const WHEN_ID = "notifications.when";

function find(settings: readonly SettingsSetting[], id: string): SettingsSetting | undefined {
  return settings.find((setting) => setting.id === id);
}

function on(setting: SettingsSetting | undefined): boolean {
  return setting !== undefined && settingValue(setting) === true;
}

export function notifyWhen(settings: readonly SettingsSetting[]): readonly string[] | undefined {
  const when = find(settings, WHEN_ID);

  if (when !== undefined) return chosenValues(when);
  const enabled = find(settings, ENABLED);

  if (enabled === undefined) return undefined;
  if (!on(enabled)) return [];

  return WHEN.filter((entry) => on(find(settings, entry.legacy))).map((entry) => entry.value);
}

export function notifyWhenChanges(
  settings: readonly SettingsSetting[],
  next: readonly string[],
): readonly SettingChange[] {
  const ordered = WHEN.map((entry) => entry.value).filter((value) => next.includes(value));

  if (find(settings, WHEN_ID) !== undefined) return [{ id: WHEN_ID, value: ordered }];

  return [
    ...WHEN.filter((entry) => find(settings, entry.legacy) !== undefined).map((entry) => ({
      id: entry.legacy,
      value: ordered.includes(entry.value),
    })),
    { id: ENABLED, value: ordered.length > 0 },
  ];
}

export function NotificationsSettings({
  connection,
  settings: saved,
}: {
  readonly connection: Connection;
  readonly settings: readonly SettingsSetting[];
}): ReactElement | null {
  const { settings, change } = useSettingChanges(connection, saved);
  const when = notifyWhen(settings);
  const subagents = find(settings, "notifications.subagents");
  const dock = find(settings, "notifications.dock");

  if (when === undefined && subagents === undefined && dock === undefined) return null;

  return (
    <>
      {when !== undefined && (
        <SettingsSection title="Notify When">
          {WHEN.map((entry) => (
            <SettingsSwitchRow
              key={entry.value}
              title={entry.label}
              checked={when.includes(entry.value)}
              onCheckedChange={(checked) =>
                void change(
                  notifyWhenChanges(
                    settings,
                    checked
                      ? [...when, entry.value]
                      : when.filter((value) => value !== entry.value),
                  ),
                )
              }
            />
          ))}
        </SettingsSection>
      )}
      {(subagents !== undefined || dock !== undefined) && (
        <SettingsSection>
          {subagents !== undefined && (
            <SettingsSwitchRow
              title="Include subagent chats"
              checked={on(subagents)}
              onCheckedChange={(value) => void change([{ id: subagents.id, value }])}
            />
          )}
          {dock !== undefined && (
            <SettingsSwitchRow
              title="Badge and bounce the Dock icon"
              checked={on(dock)}
              onCheckedChange={(value) => void change([{ id: dock.id, value }])}
            />
          )}
        </SettingsSection>
      )}
    </>
  );
}
