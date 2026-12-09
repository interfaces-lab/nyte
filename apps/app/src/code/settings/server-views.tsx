import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import type { LanguageStatus, TailscaleStatus } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Switch } from "@nyte-ai/ui/switch";
import { props } from "@stylexjs/stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { createContext, use, useState, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";
import { SettingsRow } from "../../settings-rows/rows.tsx";
import { settingsStyles } from "../../settings-rows/settings.stylex.ts";
import type { SettingsEntry } from "./model.ts";

/** What the views drawn from the server's API need: the connection, and where this window is. */
export interface SettingsScope {
  readonly connection: Connection;
  readonly folder: string;
  readonly home: string;
  /** The file the editor shows, relative to `folder`. */
  readonly active: string | null;
}

export const SettingsScopeContext = createContext<SettingsScope | null>(null);

function useScope(): SettingsScope {
  const scope = use(SettingsScopeContext);

  if (scope === null) throw new Error("A server view needs a SettingsScopeContext");

  return scope;
}

/** A view's props: the setting it draws, for its title and description. */
export interface ViewProps {
  readonly entry: SettingsEntry;
}

function Value({ children }: { readonly children: ReactNode }): ReactElement {
  return <span {...props(settingsStyles.rowValue)}>{children}</span>;
}

function failure(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function connectionText(state: ConnectionState): string {
  switch (state.kind) {
    case "connecting":
      return "Connecting";
    case "open":
      return "Connected";
    case "away":
      return `Away: ${state.reason}`;
    case "refused":
      return state.message;
    case "closed":
      return "Closed";
    default: {
      const exhaustive: never = state;

      return exhaustive;
    }
  }
}

export function ConnectionView({ entry }: ViewProps): ReactElement {
  const { connection } = useScope();
  const state = useSyncExternalStore(connection.state.subscribe, connection.state.get);

  return (
    <SettingsRow title={entry.title} description={entry.description}>
      <Value>{connectionText(state)}</Value>
    </SettingsRow>
  );
}

export function VersionView({ entry }: ViewProps): ReactElement {
  const { connection } = useScope();
  const [version, setVersion] = useState("Asking the server…");

  useMountEffect(() => {
    const stop = new AbortController();

    connection.call("server.version", {}, { signal: stop.signal }).then(
      (answer) => setVersion(`${answer.version} (${answer.build})`),
      (cause: unknown) => {
        if (!stop.signal.aborted) setVersion(failure(cause));
      },
    );

    return () => stop.abort();
  });

  return (
    <SettingsRow title={entry.title} description={entry.description}>
      <Value>{version}</Value>
    </SettingsRow>
  );
}

const TAILSCALE_STATES = {
  disabled: "Off",
  starting: "Starting",
  needs_login: "Needs sign-in",
  running: "Serving",
  stopped: "Stopped",
} as const;

function tailscaleText(status: TailscaleStatus): string {
  return [TAILSCALE_STATES[status.state], status.dns_name ?? status.address, status.error]
    .filter(Boolean)
    .join(" · ");
}

export function TailscaleView({ entry }: ViewProps): ReactElement {
  const { connection } = useScope();
  const [status, setStatus] = useState<TailscaleStatus | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const ask = (answer: Promise<TailscaleStatus>): void => {
    setMessage(null);
    answer.then(setStatus, (cause: unknown) => setMessage(failure(cause)));
  };

  useMountEffect(() => ask(connection.call("server.tailscale.status", {})));

  return (
    <SettingsRow
      title={entry.title}
      description={entry.description}
      detail={message === null ? undefined : <span role="alert">{message}</span>}
    >
      <Value>{status === null ? "Asking the server…" : tailscaleText(status)}</Value>
      <Switch
        label={entry.title}
        checked={status?.enabled === true}
        disabled={status === null}
        onCheckedChange={(next) =>
          ask(connection.call(next ? "server.tailscale.enable" : "server.tailscale.disable", {}))
        }
      />
    </SettingsRow>
  );
}

const LANGUAGE_STATES = {
  starting: "Starting",
  ready: "Ready",
  failed: "Failed",
  missing: "Not installed",
} as const;

export function LanguageServersView({ entry }: ViewProps): ReactElement {
  const { active } = useScope();

  if (active === null) {
    return (
      <SettingsRow title={entry.title} description={entry.description}>
        <Value>Open a file to see the servers that serve it</Value>
      </SettingsRow>
    );
  }

  return <LanguageServers key={active} entry={entry} path={active} />;
}

function LanguageServers({ entry, path }: ViewProps & { readonly path: string }): ReactElement {
  const { connection, folder } = useScope();
  const [servers, setServers] = useState<readonly LanguageStatus[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const check = (): void => {
    setServers(null);
    setMessage(null);
    connection.call("language.status", { folder, path }).then(
      (answer) => setServers(answer.servers),
      (cause: unknown) => setMessage(failure(cause)),
    );
  };

  useMountEffect(check);

  return (
    <>
      <SettingsRow title={entry.title} description={`${entry.description} For ${path}.`}>
        <Button size="sm" variant="outline" onClick={check}>
          Check Again
        </Button>
      </SettingsRow>
      {servers === null && (
        <SettingsRow title={message ?? "Asking the server…"}>{null}</SettingsRow>
      )}
      {servers?.length === 0 && (
        <SettingsRow title="No language server serves this file">{null}</SettingsRow>
      )}
      {servers?.map((server) => (
        <SettingsRow
          key={`${server.name} ${server.root}`}
          title={server.name}
          description={server.message ?? server.root}
        >
          <Value>{LANGUAGE_STATES[server.state]}</Value>
        </SettingsRow>
      ))}
    </>
  );
}

export function LocalApiView({ entry }: ViewProps): ReactElement {
  const { connection, home } = useScope();
  const state = useSyncExternalStore(connection.state.subscribe, connection.state.get);

  return (
    <SettingsRow title={entry.title} description={`${home}/server/nyte.sock`} controlWidth="wide">
      <Value>
        {state.kind === "open"
          ? state.sameSchema
            ? "Same API as this app"
            : "Another version of the API"
          : connectionText(state)}
      </Value>
    </SettingsRow>
  );
}
