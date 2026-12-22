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
import { persisted } from "../lib/persisted.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { OptionSelect, SettingsRow, SettingsSection, SwitchRow } from "./rows.tsx";
import { settingsStyles } from "./settings.stylex.ts";
import { useShellValue } from "./shell-value.ts";
import { UpdateCard } from "./updates.tsx";

/**
 * Whether Developer Mode is on. It shows the server's local API socket and other tools for working
 * on Nyte itself.
 */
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
  if (found?.kind === "nyte") return "Nyte opens them";

  return found?.kind === "other" && found.name !== undefined
    ? `${found.name} opens them now`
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
    <SettingsRow
      title="Default app for code and text files"
      description={defaultAppDescription(found)}
    >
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
      <SettingsRow
        title="Open folders and files in"
        description="From Finder, the Dock or the open command"
      >
        <OptionSelect
          label="Open folders and files in"
          options={APPS}
          value={settings?.openIn ?? null}
          disabled={settings === undefined}
          xstyle={settingsStyles.valueField}
          onValueChange={(openIn) => change.mutate({ openIn })}
        />
      </SettingsRow>
      <SettingsRow
        title="Start with"
        description="What Nyte opens when it launches with nothing to open"
      >
        <OptionSelect
          label="Start with"
          options={APPS}
          value={settings?.startWith ?? null}
          disabled={settings === undefined}
          xstyle={settingsStyles.valueField}
          onValueChange={(startWith) => change.mutate({ startWith })}
        />
      </SettingsRow>
      {platform === "darwin" && <DefaultAppRow />}
    </SettingsSection>
  );
}

/**
 * The General page: the update card, where folders and files opened from Finder go, the window a
 * launch opens, whether Finder opens code and text files in Nyte, and Developer Mode. Only the Nyte
 * app has the first four. In a browser the page holds Developer Mode and the server's general
 * settings.
 */
export function GeneralSettings(): ReactElement {
  const platform = getShellBridge().platform;

  return (
    <>
      {platform !== "web" && <UpdateCard />}
      {platform !== "web" && <AppRows platform={platform} />}
      <SettingsSection>
        <SwitchRow
          setting={developerMode}
          title="Developer mode"
          description="Shows the local API socket and debug tools"
        />
      </SettingsSection>
    </>
  );
}
