import { Button } from "@nyte-ai/ui/button";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useState } from "react";
import type { ReactElement } from "react";
import type { ShellUpdates } from "../../shared/bridge-contract.ts";
import { errorMessage } from "../../shared/error-message.ts";
import type { UpdateChannel } from "../../shared/update-state.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { NyteAppIcon } from "./app-icon.tsx";
import {
  OptionSelect,
  SettingsCardHead,
  SettingsRow,
  SettingsSection,
  SettingsSwitchRow,
} from "./rows.tsx";
import { settingsStyles } from "./settings.stylex.ts";
import { useShellValue } from "./shell-value.ts";

const CHANNELS: readonly { readonly value: UpdateChannel; readonly label: string }[] = [
  { value: "stable", label: "Stable" },
  { value: "nightly", label: "Nightly" },
];

const RELATIVE = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

/**
 * How long before `now` the time `iso` was, in its largest whole unit: "2 minutes ago",
 * "yesterday", "just now". Returns `undefined` when `iso` isn't a readable time.
 */
export function ago(iso: string, now: number): string | undefined {
  const at = Date.parse(iso);

  if (Number.isNaN(at)) return undefined;
  const elapsed = Math.max(0, now - at);
  const unit = UNITS.find(([, size]) => elapsed >= size);

  return unit === undefined ? "just now" : RELATIVE.format(-Math.floor(elapsed / unit[1]), unit[0]);
}

function checked(updates: ShellUpdates, now: number): string | undefined {
  const when = updates.checkedAt === undefined ? undefined : ago(updates.checkedAt, now);

  return when === undefined ? undefined : `Last checked ${when}`;
}

/** The update card's heading and the line under it, saying where this copy's next update stands. */
export function updateSummary(
  updates: ShellUpdates,
  now: number,
): { readonly title: string; readonly detail: string | undefined } {
  const last = checked(updates, now);
  const line = (...parts: (string | undefined)[]): string | undefined =>
    parts.filter((part) => part !== undefined).join(" · ") || undefined;
  const { staged, state } = updates;

  if (staged !== undefined) {
    const built = ago(staged.builtAt, now);
    const from = `${staged.source.commit.slice(0, 7)}${staged.source.dirty ? " with changes" : ""}`;

    return {
      title: `Nyte ${staged.version} is ready`,
      detail: line(built === undefined ? undefined : `Built ${built} from ${from}`, last),
    };
  }
  if (updates.unavailable !== undefined) {
    return { title: `Nyte ${updates.version}`, detail: updates.unavailable };
  }

  switch (state.kind) {
    case "idle":
    case "current":
      return { title: "Nyte is up to date", detail: line(`Version ${updates.version}`, last) };
    case "checking":
      return { title: "Checking for updates…", detail: line(`Version ${updates.version}`, last) };
    case "unreachable":
      return { title: "Couldn't check for updates", detail: state.message };
    case "downloading":
      return {
        title: `Downloading Nyte ${state.version}…`,
        detail: `${String(Math.round(state.percent))}%`,
      };
    case "ready":
      return { title: `Nyte ${state.version} is ready`, detail: last };
    case "installing":
      return { title: `Restarting into Nyte ${state.version}…`, detail: undefined };
    case "failed":
      return { title: `Couldn't download Nyte ${state.version}`, detail: state.message };
    default: {
      const exhaustive: never = state;

      return exhaustive;
    }
  }
}

function UpdateAction({ updates }: { readonly updates: ShellUpdates }): ReactElement | null {
  const bridge = getShellBridge();
  const failed = (what: string) => (cause: Error) =>
    toast.add({ type: "error", title: `Couldn't ${what}: ${errorMessage(cause)}` });
  const find = useMutation({ mutationFn: () => bridge.findUpdate(), onError: failed("check") });
  const restart = useMutation({
    mutationFn: () => bridge.restartToUpdate(),
    onError: failed("restart"),
  });
  const { state } = updates;

  if (updates.staged !== undefined || state.kind === "ready") {
    return (
      <Button
        pill
        variant="solid"
        tone="primary"
        loading={restart.isPending}
        onClick={() => restart.mutate()}
      >
        Restart to Update
      </Button>
    );
  }
  if (updates.unavailable !== undefined || state.kind === "installing") return null;

  return (
    <Button
      pill
      variant="outline"
      disabled={find.isPending || state.kind === "checking" || state.kind === "downloading"}
      onClick={() => find.mutate()}
    >
      Check Now
    </Button>
  );
}

function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());

  useMountEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);

    return () => clearInterval(timer);
  });

  return now;
}

/**
 * The card at the top of General that says where this copy's next update stands: a build an
 * install staged, or one the update feed downloaded. It offers Restart to Update or Check Now, and
 * the channel the copy follows, and whether updates install on their own.
 */
export function UpdateCard(): ReactElement {
  const bridge = getShellBridge();
  const now = useMinuteClock();
  const updates = useShellValue(
    () => bridge.getUpdates(),
    (listener) => bridge.onUpdatesChange(listener),
  );
  const channel = useMutation({
    mutationFn: (next: UpdateChannel) => bridge.setUpdateChannel(next),
    onError: (cause) =>
      toast.add({ type: "error", title: `Couldn't change the channel: ${errorMessage(cause)}` }),
  });
  const general = useShellValue(
    () => bridge.getGeneralSettings(),
    (listener) => bridge.onGeneralSettingsChange(listener),
  );
  const install = useMutation({
    mutationFn: (installUpdates: boolean) => bridge.setGeneralSettings({ installUpdates }),
    onError: (cause) =>
      toast.add({ type: "error", title: `Couldn't change the setting: ${errorMessage(cause)}` }),
  });
  const summary = updates === undefined ? undefined : updateSummary(updates, now);

  return (
    <SettingsSection>
      <SettingsCardHead
        leading={<NyteAppIcon />}
        title={summary?.title ?? "Nyte"}
        detail={summary?.detail}
      >
        {updates !== undefined && <UpdateAction updates={updates} />}
      </SettingsCardHead>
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
      {general?.installUpdates !== undefined && (
        <SettingsSwitchRow
          title="Install updates automatically"
          description="Restarts Nyte once its windows are hidden, minimized or closed"
          checked={install.isPending ? install.variables : general.installUpdates}
          onCheckedChange={(next) => install.mutate(next)}
        />
      )}
    </SettingsSection>
  );
}
