import { Button } from "@nyte-ai/ui/button";
import { toast } from "@nyte-ai/ui/toast";
import type { ReactElement } from "react";
import type { ShellUpdates } from "../../shared/bridge-contract.ts";
import { errorMessage } from "../../shared/error-message.ts";
import type { UpdateChannel } from "../../shared/update-state.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { OptionSelect, SettingsRow, SettingsSection } from "./rows.tsx";
import { settingsStyles } from "./settings.stylex.ts";
import { useShellValue } from "./shell-value.ts";

const CHANNELS: readonly { readonly value: UpdateChannel; readonly label: string }[] = [
  { value: "stable", label: "Stable" },
  { value: "nightly", label: "Nightly" },
];

function updateDescription(updates: ShellUpdates | undefined): string | undefined {
  if (updates === undefined) return undefined;
  if (updates.unavailable !== undefined) return updates.unavailable;

  const { state } = updates;

  switch (state.kind) {
    case "idle":
      return undefined;
    case "checking":
      return "Checking…";
    case "current":
      return "Up to date";
    case "unreachable":
      return `Couldn't check for updates: ${state.message}`;
    case "downloading":
      return `Downloading Nyte ${state.version}… ${String(Math.round(state.percent))}%`;
    case "ready":
      return `Nyte ${state.version} is ready to install`;
    case "installing":
      return "Restarting…";
    case "failed":
      return `Couldn't download Nyte ${state.version}: ${state.message}`;
    default: {
      const exhaustive: never = state;

      return exhaustive;
    }
  }
}

function UpdateAction({
  updates,
}: {
  readonly updates: ShellUpdates | undefined;
}): ReactElement | null {
  const bridge = getShellBridge();
  const failed = (what: string) => (cause: Error) =>
    toast.add({ type: "error", title: `Couldn't ${what}: ${errorMessage(cause)}` });
  const find = useMutation({ mutationFn: () => bridge.findUpdate(), onError: failed("check") });
  const restart = useMutation({
    mutationFn: () => bridge.restartToUpdate(),
    onError: failed("restart"),
  });

  if (updates === undefined || updates.unavailable !== undefined) return null;

  switch (updates.state.kind) {
    case "ready":
      return (
        <Button
          variant="solid"
          tone="primary"
          disabled={restart.isPending}
          onClick={() => restart.mutate()}
        >
          Restart to Update
        </Button>
      );
    case "installing":
      return null;
    default:
      return (
        <Button
          variant="outline"
          disabled={
            find.isPending ||
            updates.state.kind === "checking" ||
            updates.state.kind === "downloading"
          }
          onClick={() => find.mutate()}
        >
          Check for Updates
        </Button>
      );
  }
}

/** The Updates page: this copy's version and where its next update stands, and the channel it follows. */
export function UpdatesSettings(): ReactElement {
  const bridge = getShellBridge();
  const updates = useShellValue(
    () => bridge.getUpdates(),
    (listener) => bridge.onUpdatesChange(listener),
  );
  const channel = useMutation({
    mutationFn: (next: UpdateChannel) => bridge.setUpdateChannel(next),
    onError: (cause) =>
      toast.add({ type: "error", title: `Couldn't change the channel: ${errorMessage(cause)}` }),
  });

  return (
    <SettingsSection>
      <SettingsRow
        title={updates === undefined ? "Nyte" : `Nyte ${updates.version}`}
        description={updateDescription(updates)}
      >
        <UpdateAction updates={updates} />
      </SettingsRow>
      <SettingsRow
        title="Channel"
        description="Nightly gets a build each day, before it reaches Stable"
      >
        <OptionSelect
          label="Channel"
          options={CHANNELS}
          value={channel.isPending ? (channel.variables ?? null) : (updates?.channel ?? null)}
          disabled={updates === undefined}
          xstyle={settingsStyles.valueField}
          onValueChange={(next) => channel.mutate(next)}
        />
      </SettingsRow>
    </SettingsSection>
  );
}
