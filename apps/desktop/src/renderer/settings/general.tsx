import { Button } from "@nyte-ai/ui/button";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useState } from "react";
import type { ReactElement } from "react";
import { Type } from "typebox";
import type {
  ShellApp,
  ShellDefaultApp,
  ShellGeneralSettings,
} from "../../shared/bridge-contract.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { confirmations } from "../lib/confirmations.ts";
import { persisted } from "../lib/persisted.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useMutation } from "../lib/use-mutation.ts";
import {
  OptionSelect,
  SettingsRow,
  SettingsSection,
  SettingsSwitchRow,
  SwitchRow,
} from "./rows.tsx";
import { settingsStyles } from "./settings.stylex.ts";
import { useShellValue } from "../lib/shell-value.ts";
import { UpdateCard } from "./updates.tsx";

export const developerMode = persisted(
  "nyte.desktop.code.developer-mode.v1",
  Type.Boolean(),
  false,
);

const APPS: readonly { readonly value: ShellApp; readonly label: string }[] = [
  { value: "nyte", label: "Nyte" },
  { value: "code", label: "Nyte Code" },
];

function defaultAppDescription(found: ShellDefaultApp | undefined): string | undefined {
  if (found?.kind === "nyte") return "Nyte";

  return found?.kind === "other" && found.name !== undefined
    ? `Currently ${found.name}`
    : undefined;
}

function DefaultAppRow(): ReactElement | null {
  const bridge = getShellBridge();
  const [found, setFound] = useState<ShellDefaultApp>();

  useMountEffect(() => {
    void bridge.getDefaultApp().then(setFound, () => setFound({ kind: "unavailable" }));
  });

  const claim = useMutation({
    mutationFn: () => bridge.makeDefaultApp(),
    onSuccess: setFound,
    onError: (cause) =>
      toast.add({ type: "error", title: `Couldn't make Nyte the default: ${errorMessage(cause)}` }),
  });

  if (found?.kind === "unavailable") return null;

  return (
    <SettingsRow title="Default app for code files" description={defaultAppDescription(found)}>
      {found?.kind !== "nyte" && (
        <Button
          variant="outline"
          pill
          disabled={found === undefined || claim.isPending}
          onClick={() => claim.mutate()}
        >
          Make Nyte Default
        </Button>
      )}
    </SettingsRow>
  );
}

function AppRows({ platform }: { readonly platform: string }): ReactElement {
  const bridge = getShellBridge();
  const settings = useShellValue(
    () => bridge.getGeneralSettings(),
    (listener) => bridge.onGeneralSettingsChange(listener),
  );
  const change = useMutation({
    mutationFn: (next: Partial<ShellGeneralSettings>) => bridge.setGeneralSettings(next),
    onError: (cause) =>
      toast.add({ type: "error", title: `Couldn't change the setting: ${errorMessage(cause)}` }),
  });

  return (
    <SettingsSection>
      <SettingsRow title="Open folders and files in">
        <OptionSelect
          label="Open folders and files in"
          options={APPS}
          value={settings?.openIn ?? null}
          disabled={settings === undefined}
          xstyle={settingsStyles.valueField}
          onValueChange={(openIn) => change.mutate({ openIn })}
        />
      </SettingsRow>
      <SettingsRow title="Open at launch">
        <OptionSelect
          label="Open at launch"
          options={APPS}
          value={settings?.startWith ?? null}
          disabled={settings === undefined}
          xstyle={settingsStyles.valueField}
          onValueChange={(startWith) => change.mutate({ startWith })}
        />
      </SettingsRow>
      {platform === "darwin" && <DefaultAppRow />}
      {platform === "darwin" && settings?.menuBarIcon !== undefined && (
        <SettingsSwitchRow
          title="Show Nyte in the menu bar"
          checked={settings.menuBarIcon}
          onCheckedChange={(menuBarIcon) => change.mutate({ menuBarIcon })}
        />
      )}
    </SettingsSection>
  );
}

export function GeneralSettings(): ReactElement {
  const platform = getShellBridge().platform;

  return (
    <>
      {platform !== "web" && <UpdateCard />}
      {platform !== "web" && <AppRows platform={platform} />}
      <SettingsSection>
        <SwitchRow
          setting={confirmations.removeFolder}
          title="Confirm before removing sidebar folders"
        />
        <SwitchRow
          setting={developerMode}
          title="Developer mode"
          description="Shows API socket and revision in Server Details"
        />
      </SettingsSection>
    </>
  );
}
