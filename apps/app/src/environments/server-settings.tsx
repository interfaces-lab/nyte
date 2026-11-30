import { focusManager, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { create, props } from "@stylexjs/stylex";
import { Input } from "@nyte-ai/ui/input";
import { Loader } from "@nyte-ai/ui/loader";
import { glyph, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import { Button } from "@nyte-ai/ui/button";
import { toast } from "@nyte-ai/ui/toast";
import type { PrincipalId, TailscaleStatus } from "@nyte-ai/sdk";
import { errorMessage } from "../contract/errors.ts";
import { nyte } from "../contract/nyte.ts";
import { keys } from "../data/query-client.ts";
import { useHostProcess, useTailscale } from "../data/host.ts";
import { connection } from "../data/connection.ts";
import { useNowMinute } from "../lib/use-now-minute.ts";
import { hostDetail, useHostProcessAction } from "./host-process.tsx";
import { PairDeviceDialog } from "./pair-device.tsx";
import { SettingsRow, SettingsSection, SettingsSwitchRow } from "../settings-rows/rows.tsx";
import { ConnectionStatus, FactRow } from "../components/connection-list.tsx";
import { CopyButton } from "./remote-share.tsx";

function account(status: TailscaleStatus): { readonly title: string; readonly detail: string } {
  if (status.loginName !== undefined) {
    return { title: "Signed in to Tailscale", detail: status.loginName };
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
          status.authUrl === undefined
            ? "Add this Mac to your tailnet so your other devices can reach it."
            : "Finish signing in in your browser.",
      };
    case "needs_machine_approval":
      return {
        title: "Waiting for approval",
        detail: "An admin of your tailnet has to approve this Mac in the Tailscale admin console.",
      };
    case "running":
      return { title: "On your tailnet", detail: status.dnsName ?? status.hostname ?? "This Mac" };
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
  if (status.state === "needs_machine_approval") return "Waiting for an admin to approve this Mac.";
  if (status.state === "stopped") return status.error ?? "Stopped.";
  if (status.state === "running") return "Waiting for an HTTPS certificate…";

  return "Joining your tailnet…";
}

const HOSTNAME = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

function ServerStatus(): ReactElement | null {
  const host = useHostProcess().data;
  const now = useNowMinute();
  const act = useHostProcessAction();
  const running = host?.kind === "current" || host?.kind === "stale";

  if (nyte.host.hostProcess === undefined) return null;

  return (
    <SettingsSection>
      <FactRow
        title={
          <span {...props(styles.serverTitle)}>
            Nyte Server
            {running && <ConnectionStatus tone="on">Running</ConnectionStatus>}
          </span>
        }
        detail={<span {...props(styles.numbers)}>{hostDetail(host, now)}</span>}
      >
        {host?.kind === "offline" && (
          <Button variant="outline" disabled={act.isPending} onClick={() => act.mutate("start")}>
            Start
          </Button>
        )}
        {running && (
          <>
            <Button
              variant="outline"
              disabled={act.isPending}
              onClick={() => act.mutate("restart")}
            >
              Restart
            </Button>
            <Button
              variant="outline"
              tone="danger"
              disabled={act.isPending}
              onClick={() => act.mutate("stop")}
            >
              Stop…
            </Button>
          </>
        )}
      </FactRow>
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
  onMembers,
  onSignIn,
  onSignOut,
}: {
  readonly status: TailscaleStatus;
  readonly pending: boolean;
  readonly onEnabled: (enabled: boolean, hostname: string) => void;
  readonly onHostname: (hostname: string) => void;
  readonly onMembers: (allowed: boolean) => void;
  readonly onSignIn: () => void;
  readonly onSignOut: () => void;
}): ReactElement {
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);
  const saved = status.hostname ?? "";
  const [hostname, setHostname] = useState(saved);
  const signedIn = status.loginName !== undefined;
  const tagged = status.tags.length > 0;
  const { title, detail } = account(status);

  return (
    <SettingsSection
      title="Tailscale"
      note="Sign out and back in to change this Mac's tags or control server."
    >
      <FactRow glyph={<TailscaleMark />} title={title} detail={detail}>
        {status.state === "needs_login" && (
          <Button variant="solid" tone="primary" disabled={pending} onClick={onSignIn}>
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
      <SettingsSwitchRow
        title="Only my Tailscale account can connect"
        {...(tagged && {
          description:
            "A tagged node has no owner, so anyone your tailnet's policy lets reach it can connect",
        })}
        checked={!status.allowTailnetMembers}
        disabled={pending || tagged || !status.enabled}
        onCheckedChange={(owner) => onMembers(!owner)}
      />
      <FactRow title="Tags">
        <span {...props(text.base, styles.value)}>{tagged ? status.tags.join(", ") : "None"}</span>
      </FactRow>
      <FactRow title="Control Server">
        <span {...props(text.base, styles.value)}>
          {status.controlUrl === undefined ? "Tailscale" : new URL(status.controlUrl).host}
        </span>
      </FactRow>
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
      <ConfirmDialog
        open={confirmingSignOut}
        title="Sign out of Tailscale?"
        description="This Mac leaves your tailnet and stops serving over Tailscale. Devices connected over Tailscale are disconnected."
        confirmLabel="Sign Out"
        pendingLabel="Signing Out…"
        onOpenChange={setConfirmingSignOut}
        onConfirm={() => {
          setConfirmingSignOut(false);
          onSignOut();
        }}
      />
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
      placeholder="nyte"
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

function ConnectedDevices({ active }: { readonly active: boolean }): ReactElement {
  const client = useQueryClient();

  const clients = useQuery({
    queryKey: keys.clients,
    queryFn: async () => {
      const connected = connection();

      return { self: connected.principal, rows: await connected.clients.read() };
    },
    enabled: active,
    staleTime: 0,
    refetchOnWindowFocus: "always",
  });

  const disconnect = useMutation({
    mutationFn: (principal: PrincipalId) => connection().principals.revoke(principal),
    onError: (cause) =>
      toast.add({
        type: "error",
        title: `Couldn't disconnect the device: ${errorMessage(cause)}`,
        id: "clients",
      }),
    onSettled: () => client.invalidateQueries({ queryKey: keys.clients }),
  });

  const data = clients.data;

  const devices =
    data === undefined
      ? []
      : Map.groupBy(data.rows, (row) => row.principal)
          .values()
          .map((rows) => ({ first: rows[0], count: rows.length }))
          .filter((device) => device.first !== undefined)
          .toArray()
          .toSorted(
            (a, b) =>
              Number(b.first?.principal === data.self) - Number(a.first?.principal === data.self),
          );

  return (
    <SettingsSection title="Connected Devices">
      {data === undefined && (
        <FactRow title={clients.isError ? errorMessage(clients.error) : "Checking…"} />
      )}
      {devices.map(({ first: row, count }) => (
        <FactRow
          key={row.principal}
          title={row.principal === data?.self ? "This Mac" : row.name}
          detail={
            <span {...props(styles.numbers)}>
              {count === 1
                ? `Nyte ${row.version}`
                : `Nyte ${row.version} · ${String(count)} windows`}
            </span>
          }
        >
          {row.principal === data?.self ? (
            <span {...props(text.sm, styles.thisDevice)}>This device</span>
          ) : (
            <Button
              variant="outline"
              disabled={disconnect.isPending}
              onClick={() => disconnect.mutate(row.principal)}
            >
              Disconnect
            </Button>
          )}
        </FactRow>
      ))}
    </SettingsSection>
  );
}

export function RemoteAccess(): ReactElement {
  const view = useTailscale();
  const active = useSyncExternalStore(subscribeToWindowFocus, readWindowFocus, readWindowFocus);
  const [pairing, setPairing] = useState(false);
  const status = view?.status ?? null;

  const failed = (what: string) => (cause: unknown) =>
    toast.add({
      type: "error",
      title: `Couldn't ${what}: ${errorMessage(cause)}`,
      id: "remote-access",
    });

  const change = useMutation({
    mutationFn: (input: {
      readonly enabled: boolean;
      readonly hostname?: string;
      readonly allowTailnetMembers: boolean;
    }) =>
      input.enabled
        ? connection().tailscale.enable({
            ...(input.hostname === undefined || input.hostname === ""
              ? {}
              : { hostname: input.hostname }),
            allowTailnetMembers: input.allowTailnetMembers,
          })
        : connection().tailscale.disable(),
    onError: failed("change Tailscale"),
  });

  const signIn = useMutation({
    mutationFn: async () => {
      const url = status?.authUrl ?? (await connection().tailscale.login()).authUrl;

      if (url === undefined) throw new Error("Tailscale gave no sign-in link yet. Try again.");
      await nyte.host.openExternal({ url });
    },
    onError: failed("start the Tailscale sign-in"),
  });

  const signOut = useMutation({
    mutationFn: () => connection().tailscale.logout(),
    onError: failed("sign out of Tailscale"),
  });

  const members = status?.allowTailnetMembers ?? false;

  return (
    <>
      <ServerStatus />
      {status?.enabled === true && (
        <RemoteAddress status={status} onPair={() => setPairing(true)} />
      )}
      {status !== null && (
        <TailscaleSection
          key={status.hostname ?? ""}
          status={status}
          pending={change.isPending || signIn.isPending || signOut.isPending}
          onEnabled={(enabled, hostname) =>
            change.mutate({ enabled, hostname, allowTailnetMembers: members })
          }
          onHostname={(hostname) =>
            change.mutate({ enabled: true, hostname, allowTailnetMembers: members })
          }
          onMembers={(allowTailnetMembers) => change.mutate({ enabled: true, allowTailnetMembers })}
          onSignIn={() => signIn.mutate()}
          onSignOut={() => signOut.mutate()}
        />
      )}
      {view?.error != null && (
        <SettingsSection>
          <FactRow title="Tailscale" detail={errorMessage(view.error)} />
        </SettingsSection>
      )}
      <ConnectedDevices active={active} />
      <PairDeviceDialog
        open={pairing}
        address={status?.https === "available" ? status.address : undefined}
        onOpenChange={setPairing}
      />
    </>
  );
}

const styles = create({
  serverTitle: { display: "inline-flex", alignItems: "center", gap: space.s2 },
  numbers: { fontVariantNumeric: "tabular-nums" },
  address: { fontFamily: type.fontMono, overflowWrap: "anywhere" },
  thisDevice: { color: role.contentTertiary },
  value: { color: role.contentSecondary },
  mark: { width: glyph.md, height: glyph.md },
  markLit: { fill: role.contentSecondary },
  markDim: { fill: role.contentQuaternary },
});

const subscribeToWindowFocus = (notify: () => void): (() => void) => focusManager.subscribe(notify);

const readWindowFocus = (): boolean => focusManager.isFocused();
