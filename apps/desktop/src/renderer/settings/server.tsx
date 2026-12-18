import { create, props } from "@stylexjs/stylex";
import { Input } from "@nyte-ai/ui/input";
import { Loader } from "@nyte-ai/ui/loader";
import { glyph, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import { Button } from "@nyte-ai/ui/button";
import { toast } from "@nyte-ai/ui/toast";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { TailscaleStatus } from "@nyte-ai/sdk/server";
import { useSnapshotFeed } from "@nyte-ai/sdk/react";
import type { FeedState } from "@nyte-ai/sdk/react";
import { openExternal } from "../lib/open-external.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { PairDeviceDialog, usePairingFeed } from "./pair-device.tsx";
import { SettingsRow, SettingsSection, SettingsSwitchRow } from "./rows.tsx";
import { ConnectionStatus, FactRow } from "./connection-list.tsx";
import { CopyButton } from "./remote-share.tsx";
import { errorMessage } from "../../shared/error-message.ts";
import { connectionText } from "./developer.tsx";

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

const HOSTNAME = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

function ThisServer({
  connection,
  name,
  version,
  pending,
  onRename,
}: {
  readonly connection: Connection;
  readonly name: string;
  readonly version: string | undefined;
  readonly pending: boolean;
  readonly onRename: (name: string) => void;
}): ReactElement {
  const state = useSyncExternalStore(connection.state.subscribe, connection.state.get);
  const [draft, setDraft] = useState(name);

  const commit = (): void => {
    const next = draft.trim();

    if (next !== name) onRename(next);
  };

  return (
    <SettingsSection>
      <SettingsRow
        title="Name"
        description="Paired devices and the menu bar show the server by this name"
      >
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
      <SettingsRow
        title="Status"
        description={version === undefined ? undefined : `Nyte ${version}`}
      >
        <span {...props(styles.value)}>{connectionText(state)}</span>
      </SettingsRow>
    </SettingsSection>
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
    <SettingsSection>
      <FactRow
        title="Remote Address"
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
            <CopyButton label="Address" value={address} />
            <Button variant="solid" tone="primary" onClick={onPair}>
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
    </SettingsSection>
  );
}

function TailscaleSection({
  status,
  pending,
  onEnabled,
  onHostname,
  onSignIn,
  onSignOut,
}: {
  readonly status: TailscaleStatus;
  readonly pending: boolean;
  readonly onEnabled: (enabled: boolean, hostname: string) => void;
  readonly onHostname: (hostname: string) => void;
  readonly onSignIn: (url: string) => void;
  readonly onSignOut: () => void;
}): ReactElement {
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);
  const saved = status.hostname;
  const [hostname, setHostname] = useState(saved);
  const signedIn = status.login_name !== undefined;
  const authUrl = status.auth_url;
  const { title, detail } = account(status);

  return (
    <SettingsSection title="Tailscale">
      <FactRow glyph={<TailscaleMark />} title={title} detail={detail}>
        {status.state === "needs_login" && authUrl !== undefined && (
          <Button
            variant="solid"
            tone="primary"
            disabled={pending}
            onClick={() => onSignIn(authUrl)}
          >
            Sign In…
          </Button>
        )}
        {signedIn && (
          <Button variant="outline" disabled={pending} onClick={() => setConfirmingSignOut(true)}>
            Sign Out…
          </Button>
        )}
      </FactRow>
      <SettingsSwitchRow
        title="Serve over Tailscale"
        checked={status.enabled}
        disabled={pending}
        onCheckedChange={(enabled) =>
          onEnabled(enabled, HOSTNAME.test(hostname) ? hostname : saved)
        }
      />
      <SettingsRow
        title="Preferred Hostname"
        description="Tailscale may assign a different address"
      >
        <HostnameInput
          draft={hostname}
          current={saved}
          disabled={pending}
          onDraft={setHostname}
          onCommit={(next) => {
            if (status.enabled) onHostname(next);
          }}
        />
      </SettingsRow>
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

function HostnameInput({
  draft,
  current,
  disabled,
  onDraft,
  onCommit,
}: {
  readonly draft: string;
  readonly current: string;
  readonly disabled: boolean;
  readonly onDraft: (hostname: string) => void;
  readonly onCommit: (hostname: string) => void;
}): ReactElement {
  const valid = HOSTNAME.test(draft);

  const commit = (): void => {
    if (valid && draft !== current) onCommit(draft);
  };

  return (
    <Input
      aria-label="Hostname"
      value={draft}
      placeholder={current}
      disabled={disabled}
      aria-invalid={draft !== "" && !valid}
      spellCheck={false}
      onChange={(event) => onDraft(event.currentTarget.value.toLowerCase())}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
      }}
    />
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

/**
 * The Server page: this Mac's server by name and status, the address its devices reach it at,
 * Tailscale, and the devices paired with it.
 */
export function ServerSettings({ connection }: { readonly connection: Connection }): ReactElement {
  const view = useTailscaleFeed(connection);
  const server = useSnapshotFeed(
    "server.watch",
    (signal) => connection.watch("server.watch", {}, { signal }),
    [connection],
  );
  const [pairing, setPairing] = useState(false);
  const status = view.status === "ready" ? view.data : null;

  const failed = (what: string) => (cause: unknown) =>
    toast.add({
      type: "error",
      title: `Couldn't ${what}: ${errorMessage(cause)}`,
      id: "remote-access",
    });

  const change = useMutation({
    mutationFn: (input: { readonly enabled: boolean; readonly hostname?: string }) =>
      input.enabled
        ? connection.call(
            "server.tailscale.enable",
            input.hostname === undefined || input.hostname === ""
              ? {}
              : { hostname: input.hostname },
          )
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

  return (
    <>
      {server.status === "ready" && (
        <ThisServer
          key={server.data.name}
          connection={connection}
          name={server.data.name}
          version={server.data.version}
          pending={rename.isPending}
          onRename={(name) => rename.mutate(name)}
        />
      )}
      {status?.enabled === true && (
        <RemoteAddress status={status} onPair={() => setPairing(true)} />
      )}
      {status !== null && (
        <TailscaleSection
          key={status.hostname}
          status={status}
          pending={change.isPending || signOut.isPending}
          onEnabled={(enabled, hostname) => change.mutate({ enabled, hostname })}
          onHostname={(hostname) => change.mutate({ enabled: true, hostname })}
          onSignIn={(url) => openExternal(url, "Couldn't open the Tailscale sign-in.")}
          onSignOut={() => signOut.mutate()}
        />
      )}
      {view.status === "error" && (
        <SettingsSection>
          <FactRow title="Tailscale" detail={view.message} />
        </SettingsSection>
      )}
      <PairedDevices connection={connection} />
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
  value: { marginInlineEnd: space.s3, color: role.contentSecondary },
  address: { fontFamily: type.fontMono, overflowWrap: "anywhere" },
  mark: { width: glyph.md, height: glyph.md },
  markLit: { fill: role.contentSecondary },
  markDim: { fill: role.contentQuaternary },
});
