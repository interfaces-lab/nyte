import type { Connection } from "@nyte-ai/sdk/connect";
import type { ApiJSON as Json, SettingsSetting } from "@nyte-ai/sdk/server";
import { settingValue } from "@nyte-ai/sdk/view";
import { toast } from "@nyte-ai/ui/toast";
import type { ReactElement } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { SettingsSection, SettingsSwitchRow } from "./rows.tsx";
import { chosenValues } from "./server-settings.tsx";

/** A setting to change and its new value, as `settings.set` takes it. */
export interface SettingChange {
  readonly id: string;
  readonly value: Json;
}

const WHEN = [
  { value: "waiting", label: "Needs you", legacy: "notifications.waiting" },
  { value: "failed", label: "Fails", legacy: "notifications.failed" },
  { value: "done", label: "Finishes", legacy: "notifications.done" },
] as const;

const ENABLED = "notifications.enabled";

const WHEN_ID = "notifications.when";

function find(settings: readonly SettingsSetting[], id: string): SettingsSetting | undefined {
  return settings.find((setting) => setting.id === id);
}

function on(setting: SettingsSetting | undefined): boolean {
  return setting !== undefined && settingValue(setting) === true;
}

/**
 * When a chat notifies, read from `notifications.when`. A server without that setting answers from
 * `notifications.enabled` and the three switches it gates. Returns `undefined` when the server has
 * neither.
 */
export function notifyWhen(settings: readonly SettingsSetting[]): readonly string[] | undefined {
  const when = find(settings, WHEN_ID);

  if (when !== undefined) return chosenValues(when);
  const enabled = find(settings, ENABLED);

  if (enabled === undefined) return undefined;
  if (!on(enabled)) return [];

  return WHEN.filter((entry) => on(find(settings, entry.legacy))).map((entry) => entry.value);
}

/**
 * The setting changes that store `next`. That is `notifications.when`, or on a server without it,
 * `notifications.enabled` and the three switches it gates.
 */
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

/**
 * The Notifications page: which chats notify, whether subagents' do, and the Dock badge. The
 * server keeps them, so every device paired with it shares them.
 */
export function NotificationsSettings({
  connection,
  settings,
}: {
  readonly connection: Connection;
  readonly settings: readonly SettingsSetting[];
}): ReactElement | null {
  const change = useMutation({
    mutationFn: async (changes: readonly SettingChange[]) => {
      for (const each of changes) await connection.call("settings.set", each);
    },
    onError: (cause) =>
      toast.add({ type: "error", title: `Couldn't change the setting: ${errorMessage(cause)}` }),
  });
  const when = notifyWhen(settings);
  const subagents = find(settings, "notifications.subagents");
  const dock = find(settings, "notifications.dock");

  if (when === undefined && subagents === undefined && dock === undefined) return null;

  return (
    <>
      {when !== undefined && (
        <SettingsSection title="Notify Me When a Chat">
          {WHEN.map((entry) => (
            <SettingsSwitchRow
              key={entry.value}
              title={entry.label}
              checked={when.includes(entry.value)}
              onCheckedChange={(checked) =>
                change.mutate(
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
              onCheckedChange={(value) => change.mutate([{ id: subagents.id, value }])}
            />
          )}
          {dock !== undefined && (
            <SettingsSwitchRow
              title="Badge the Dock icon"
              checked={on(dock)}
              onCheckedChange={(value) => change.mutate([{ id: dock.id, value }])}
            />
          )}
        </SettingsSection>
      )}
    </>
  );
}
