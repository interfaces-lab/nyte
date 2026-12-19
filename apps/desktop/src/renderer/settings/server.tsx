import { create, props } from "@stylexjs/stylex";
import { Input } from "@nyte-ai/ui/input";
import { Loader } from "@nyte-ai/ui/loader";
import { glyph } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import { Button } from "@nyte-ai/ui/button";
import { toast } from "@nyte-ai/ui/toast";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { SettingsSetting, TailscaleStatus } from "@nyte-ai/sdk/server";
import { settingValue } from "@nyte-ai/sdk/view";
import type { ModelCatalog } from "@nyte-ai/sdk/view";
import { useSnapshotFeed } from "@nyte-ai/sdk/react";
import type { FeedState } from "@nyte-ai/sdk/react";
import { openExternal } from "../lib/open-external.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { PairDeviceDialog, usePairingFeed } from "./pair-device.tsx";
import type { SettingChange } from "./notifications.tsx";
import { OptionSelect, SettingsRow, SettingsSection, SettingsSwitchRow } from "./rows.tsx";
import { ServerCard } from "./server-card.tsx";
import type { ServerInfo } from "./server-card.tsx";
import type { ServerState } from "./server-state.ts";
import { ConnectionStatus, FactRow } from "./connection-list.tsx";
import { CopyButton } from "./remote-share.tsx";
import { errorMessage } from "../../shared/error-message.ts";

function useTailscaleFeed(connection: Connection): FeedState<TailscaleStatus> {
  return useSnapshotFeed(
    "server.tailscale.watch",
    (signal) => connection.watch("server.tailscale.watch", {}, { signal }),
    [connection],
  );
}

const GRACE_MS = 1000;

function account(status: TailscaleStatus): { readonly title: string; readonly detail: string } {
  if (status.login_name !== undefined) {
    return { title: "Signed in to Tailscale", detail: status.login_name };
  }

  switch (status.state) {
    case "disabled":
      return { title: "Tailscale", detail: "Off" };
    case "starting":
      return { title: "Tailscale", detail: "Starting…" };
    case "needs_login":
      return {
        title: "Sign in to Tailscale",
        detail:
          status.auth_url === undefined
            ? "Add this Mac to your tailnet so your other devices can reach it."
            : "Finish signing in in your browser.",
      };
    case "running":
      return { title: "On your tailnet", detail: status.dns_name ?? status.hostname };
    case "stopped":
      return { title: "Tailscale", detail: status.error ?? "Stopped." };
    default: {
      const _exhaustive: never = status.state;

      return _exhaustive;
    }
  }
}

function addressProgress(status: TailscaleStatus): string {
  if (status.https === "unavailable") {
    return "Turn on MagicDNS and HTTPS certificates in the Tailscale admin console. Nyte keeps trying.";
  }
  if (status.state === "needs_login") return "Sign in to Tailscale to get an address.";
  if (status.state === "stopped") return status.error ?? "Stopped.";
  if (status.state === "running") return "Waiting for an HTTPS certificate…";

  return "Joining your tailnet…";
}

function NameRow({
  name,
  pending,
  onRename,
}: {
  readonly name: string;
  readonly pending: boolean;
  readonly onRename: (name: string) => void;
}): ReactElement {
  const [draft, setDraft] = useState(name);

  const commit = (): void => {
    const next = draft.trim();

    if (next !== "" && next !== name) onRename(next);
  };

  return (
    <SettingsRow title="Name" description="Paired devices and the menu bar show this name">
      <Input
        aria-label="Name"
        value={draft}
        placeholder={name}
        maxLength={64}
        disabled={pending}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
        }}
      />
    </SettingsRow>
  );
}

function RemoteAddress({
  status,
  onPair,
}: {
  readonly status: TailscaleStatus;
  readonly onPair: () => void;
}): ReactElement {
  const address = status.https === "available" ? status.address : undefined;

  return (
    <FactRow
      title="Remote address"
      detail={
        address === undefined ? (
          addressProgress(status)
        ) : (
          <span {...props(styles.address)}>{address}</span>
        )
      }
    >
      {address !== undefined ? (
        <>
          <CopyButton label="Address" value={address} pill />
          <Button pill variant="solid" tone="primary" onClick={onPair}>
            Pair Device…
          </Button>
        </>
      ) : status.state === "stopped" ? (
        <ConnectionStatus tone="err">Stopped</ConnectionStatus>
      ) : status.https === "unavailable" ? (
        <ConnectionStatus tone="warn">No certificate</ConnectionStatus>
      ) : (
        status.state !== "needs_login" && <Loader />
      )}
    </FactRow>
  );
}

function TailscaleSection({
  status,
  pending,
  onEnabled,
  onSignIn,
  onSignOut,
}: {
  readonly status: TailscaleStatus;
  readonly pending: boolean;
  readonly onEnabled: (enabled: boolean) => void;
  readonly onSignIn: (url: string) => void;
  readonly onSignOut: () => void;
}): ReactElement {
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);
  const signedIn = status.login_name !== undefined;
  const authUrl = status.auth_url;
  const { title, detail } = account(status);

  return (
    <SettingsSection title="Tailscale">
      <FactRow glyph={<TailscaleMark />} title={title} detail={detail}>
        {status.state === "needs_login" && authUrl !== undefined && (
          <Button
            pill
            variant="solid"
            tone="primary"
            disabled={pending}
            onClick={() => onSignIn(authUrl)}
          >
            Sign In…
          </Button>
        )}
        {signedIn && (
          <Button
            pill
            variant="outline"
            disabled={pending}
            onClick={() => setConfirmingSignOut(true)}
          >
            Sign Out…
          </Button>
        )}
      </FactRow>
      <SettingsSwitchRow
        title="Serve over Tailscale"
        description="Devices on your tailnet can reach this server"
        checked={status.enabled}
        disabled={pending}
        onCheckedChange={onEnabled}
      />
      {confirmingSignOut && (
        <ConfirmDialog
          open
          pending={false}
          error={undefined}
          title="Sign out of Tailscale?"
          description="This Mac leaves your tailnet and stops serving over Tailscale. Devices connected over Tailscale are disconnected."
          confirmLabel="Sign Out"
          onClose={() => setConfirmingSignOut(false)}
          onConfirm={() => {
            setConfirmingSignOut(false);
            onSignOut();
          }}
        />
      )}
    </SettingsSection>
  );
}

function TailscaleMark(): ReactElement {
  const dots = [0, 1, 2].flatMap((row) => [0, 1, 2].map((column) => ({ row, column })));

  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" {...props(styles.mark)}>
      {dots.map(({ row, column }) => (
        <circle
          key={`${String(row)}-${String(column)}`}
          cx={3 + column * 5}
          cy={3 + row * 5}
          r={1.6}
          {...props(row === 1 || (row === 2 && column === 1) ? styles.markLit : styles.markDim)}
        />
      ))}
    </svg>
  );
}

function connections(count: number): string {
  return count === 0 ? "Not connected" : count === 1 ? "Connected" : `${String(count)} connections`;
}

function Presence({ connected }: { readonly connected: number }): string | ReactElement {
  const [held, setHeld] = useState(connected);
  if (connected > 0 && connected !== held) setHeld(connected);
  if (connected > 0 || held === 0) return connections(connected);

  return <Dropped held={held} onLapse={() => setHeld(0)} />;
}

function Dropped({
  held,
  onLapse,
}: {
  readonly held: number;
  readonly onLapse: () => void;
}): string {
  useMountEffect(() => {
    const timer = setTimeout(onLapse, GRACE_MS);

    return () => clearTimeout(timer);
  });

  return connections(held);
}

function PairedDevices({ connection }: { readonly connection: Connection }): ReactElement {
  const pairing = usePairingFeed(connection, (snapshot) => snapshot.devices);
  const [unpairing, setUnpairing] = useState<{ readonly key: string; readonly name: string }>();

  const unpair = useMutation({
    mutationFn: (device: string) => connection.call("server.pairing.remove", { device }),
    onSuccess: () => setUnpairing(undefined),
    onError: (cause) =>
      toast.add({
        type: "error",
        title: `Couldn't unpair the device: ${errorMessage(cause)}`,
        id: "clients",
      }),
  });

  const devices = pairing.status === "ready" ? pairing.data : undefined;

  return (
    <SettingsSection title="Paired Devices">
      {devices === undefined && (
        <FactRow title={pairing.status === "error" ? pairing.message : "Checking…"} />
      )}
      {devices?.length === 0 && <FactRow title="No paired devices" />}
      {devices?.map((device) => (
        <FactRow
          key={device.key}
          title={device.name}
          detail={
            <span {...props(styles.numbers)}>
              {[
                device.login,
                `Paired ${new Date(device.paired_at).toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                })}`,
              ]
                .filter((part) => part !== undefined)
                .join(" · ")}
              {" · "}
              <Presence connected={device.connected} />
            </span>
          }
        >
          <Button
            pill
            variant="outline"
            disabled={unpair.isPending}
            onClick={() => setUnpairing({ key: device.key, name: device.name })}
          >
            Unpair…
          </Button>
        </FactRow>
      ))}
      {unpairing !== undefined && (
        <ConfirmDialog
          open
          pending={unpair.isPending}
          error={undefined}
          title={`Unpair ${unpairing.name}?`}
          description="Its connections end, and it can't reach this Mac until you pair it again."
          confirmLabel="Unpair"
          onClose={() => setUnpairing(undefined)}
          onConfirm={() => unpair.mutate(unpairing.key)}
        />
      )}
    </SettingsSection>
  );
}

const SLEEP_CHOICES = [
  { value: "keep_awake", label: "Keep it awake" },
  { value: "pause", label: "Pause them" },
] as const;

function find(settings: readonly SettingsSetting[], id: string): SettingsSetting | undefined {
  return settings.find((setting) => setting.id === id);
}

/**
 * What working agents do when the Mac would sleep, read from `agents.sleep`. A server without that
 * setting answers from `agents.keep_awake` instead. Returns `undefined` when the server has
 * neither.
 */
export function sleepChoice(settings: readonly SettingsSetting[]): string | undefined {
  const sleep = find(settings, "agents.sleep");

  if (sleep !== undefined) {
    const value = settingValue(sleep);

    return typeof value === "string" ? value : undefined;
  }
  const awake = find(settings, "agents.keep_awake");

  if (awake === undefined) return undefined;

  return settingValue(awake) === false ? "pause" : "keep_awake";
}

/**
 * The setting changes that store `choice`. That is `agents.sleep`, or on a server without it, the
 * `agents.keep_awake` and `agents.pause_on_sleep` switches.
 */
export function sleepChanges(
  settings: readonly SettingsSetting[],
  choice: string,
): readonly SettingChange[] {
  if (find(settings, "agents.sleep") !== undefined) return [{ id: "agents.sleep", value: choice }];
  const awake = choice === "keep_awake";

  return [
    { id: "agents.keep_awake", value: awake },
    ...(awake || find(settings, "agents.pause_on_sleep") === undefined
      ? []
      : [{ id: "agents.pause_on_sleep", value: true }]),
  ];
}

const SNAPSHOT_DAYS = [7, 14, 30, 90, 365];

function AgentRows({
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
  const sleep = sleepChoice(settings);
  const declared = find(settings, "agents.sleep")?.choices;
  const snapshots = find(settings, "storage.snapshot_days");
  const days = snapshots === undefined ? undefined : settingValue(snapshots);
  const kept = typeof days === "number" ? days : undefined;

  if (sleep === undefined && snapshots === undefined) return null;

  return (
    <SettingsSection>
      {sleep !== undefined && (
        <SettingsRow title="When the Mac sleeps" description="Agents that are working">
          <OptionSelect
            label="When the Mac sleeps"
            options={
              declared === undefined || declared.length === 0
                ? SLEEP_CHOICES
                : declared.map((choice) => ({ value: choice.value, label: choice.title }))
            }
            value={sleep}
            onValueChange={(next) => change.mutate(sleepChanges(settings, next))}
          />
        </SettingsRow>
      )}
      {snapshots !== undefined && (
        <SettingsRow title="Keep run snapshots for">
          <OptionSelect
            label="Keep run snapshots for"
            options={[...new Set([...SNAPSHOT_DAYS, ...(kept === undefined ? [] : [kept])])]
              .toSorted((a, b) => a - b)
              .map((count) => ({
                value: String(count),
                label: `${String(count)} ${count === 1 ? "day" : "days"}`,
              }))}
            value={kept === undefined ? null : String(kept)}
            onValueChange={(next) => change.mutate([{ id: snapshots.id, value: Number(next) }])}
          />
        </SettingsRow>
      )}
    </SettingsSection>
  );
}

/**
 * The Server page: its card with Restart and Stop and its name, the address its devices reach it
 * at, Tailscale, the devices paired with it, and what agents do while the Mac sleeps.
 */
export function ServerSettings({
  connection,
  server,
  settings,
  catalog,
}: {
  readonly connection: Connection;
  readonly server: ServerState;
  readonly settings: readonly SettingsSetting[];
  readonly catalog: ModelCatalog | undefined;
}): ReactElement {
  const view = useTailscaleFeed(connection);
  const watched = useSnapshotFeed(
    "server.watch",
    (signal) => connection.watch("server.watch", {}, { signal }),
    [connection],
  );
  const [pairing, setPairing] = useState(false);
  const status = view.status === "ready" ? view.data : null;
  const data = watched.status === "ready" ? watched.data : undefined;
  const startedAt: unknown =
    data !== undefined && "started_at" in data ? data.started_at : undefined;
  const info: ServerInfo | undefined =
    data === undefined
      ? undefined
      : {
          version: data.version,
          build: data.build,
          ...(data.home === undefined ? {} : { home: data.home }),
          ...(typeof startedAt === "string" ? { started_at: startedAt } : {}),
        };

  const failed = (what: string) => (cause: unknown) =>
    toast.add({
      type: "error",
      title: `Couldn't ${what}: ${errorMessage(cause)}`,
      id: "remote-access",
    });

  const change = useMutation({
    mutationFn: (enabled: boolean) =>
      enabled
        ? connection.call("server.tailscale.enable", {})
        : connection.call("server.tailscale.disable", {}),
    onError: failed("change Tailscale"),
  });

  const signOut = useMutation({
    mutationFn: () => connection.call("server.tailscale.logout", {}),
    onError: failed("sign out of Tailscale"),
  });

  const rename = useMutation({
    mutationFn: (name: string) => connection.call("server.rename", { name }),
    onError: failed("change the name"),
  });

  const providerName = (provider: string): string =>
    catalog?.providers.find((entry) => entry.id === provider)?.name ?? provider;
  const running = server.status !== "stopped";

  return (
    <>
      <ServerCard connection={connection} server={server} info={info} providerName={providerName}>
        {running && data !== undefined && (
          <NameRow
            key={data.name}
            name={data.name}
            pending={rename.isPending}
            onRename={(name) => rename.mutate(name)}
          />
        )}
      </ServerCard>
      {running && status?.enabled === true && (
        <SettingsSection title="Remote Access">
          <RemoteAddress status={status} onPair={() => setPairing(true)} />
        </SettingsSection>
      )}
      {running && status !== null && (
        <TailscaleSection
          status={status}
          pending={change.isPending || signOut.isPending}
          onEnabled={(enabled) => change.mutate(enabled)}
          onSignIn={(url) => openExternal(url, "Couldn't open the Tailscale sign-in.")}
          onSignOut={() => signOut.mutate()}
        />
      )}
      {running && view.status === "error" && (
        <SettingsSection>
          <FactRow title="Tailscale" detail={view.message} />
        </SettingsSection>
      )}
      {running && <PairedDevices connection={connection} />}
      {running && <AgentRows connection={connection} settings={settings} />}
      {pairing && (
        <PairDeviceDialog
          connection={connection}
          address={status?.https === "available" ? status.address : undefined}
          onClose={() => setPairing(false)}
        />
      )}
    </>
  );
}

const styles = create({
  numbers: { fontVariantNumeric: "tabular-nums" },
  address: { fontFamily: type.fontMono, overflowWrap: "anywhere", userSelect: "text" },
  mark: { width: glyph.md, height: glyph.md },
  markLit: { fill: role.contentSecondary },
  markDim: { fill: role.contentQuaternary },
});
