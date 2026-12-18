import { Button } from "@nyte-ai/ui/button";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useState } from "react";
import type { ReactElement } from "react";
import type {
  ShellApp,
  ShellDefaultApp,
  ShellGeneralSettings,
} from "../../shared/bridge-contract.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { OptionSelect, SettingsRow, SettingsSection } from "./rows.tsx";
import { settingsStyles } from "./settings.stylex.ts";
import { useShellValue } from "./shell-value.ts";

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

function AppRows(): ReactElement {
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
        description="From Finder, the Dock, or the open command. Nyte starts a chat in the folder; Nyte Code opens it in the editor"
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
        description="The window Nyte opens when it launches with nothing to open"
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
    </SettingsSection>
  );
}

function DefaultAppSection(): ReactElement | null {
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
    <SettingsSection
      title="Default app"
      description="What opens when you double-click a file in Finder."
    >
      <SettingsRow title="Code and text files" description={defaultAppDescription(found)}>
        {found?.kind !== "nyte" && (
          <Button
            variant="outline"
            disabled={found === undefined || claim.isPending}
            onClick={() => claim.mutate()}
          >
            Make Nyte Default
          </Button>
        )}
      </SettingsRow>
    </SettingsSection>
  );
}

/**
 * The General page: where folders and files opened from Finder go, the window a launch opens, and
 * whether Finder opens code and text files in Nyte. Only the Nyte app keeps these; in a browser the
 * page holds only the server's settings with no section.
 */
export function GeneralSettings(): ReactElement | null {
  const platform = getShellBridge().platform;

  if (platform === "web") return null;

  return (
    <>
      <AppRows />
      {platform === "darwin" && <DefaultAppSection />}
    </>
  );
}
