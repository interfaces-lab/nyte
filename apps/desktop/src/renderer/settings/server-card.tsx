import { api } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Popover } from "@nyte-ai/ui/popover";
import { Row } from "@nyte-ai/ui/row";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { Fragment, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { shownHost } from "../lib/hosts-bridge.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { usePersisted } from "../lib/persisted.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { developerMode } from "./general.tsx";
import { NyteAppIcon } from "./app-icon.tsx";
import { FactRow } from "./connection-list.tsx";
import { SettingsCardHead, SettingsSection } from "./rows.tsx";
import { serverThere, STATUS_LABEL } from "./server-state.ts";
import type { ServerState } from "./server-state.ts";

export interface ServerInfo {
  readonly version: string;
  readonly build: string;
  readonly home?: string;
  readonly started_at?: string;
}

type ServerAction = "restart" | "stop" | "start";

const MINUTE = 60_000;

export function formatUptime(startedAt: string, now: number): string | undefined {
  const started = Date.parse(startedAt);

  if (Number.isNaN(started)) return undefined;
  const minutes = Math.max(0, Math.floor((now - started) / MINUTE));
  const days = Math.floor(minutes / (24 * 60));
  const hours = Math.floor(minutes / 60) % 24;

  if (days > 0) return `${String(days)}d ${String(hours)}h`;
  if (hours > 0) return `${String(hours)}h ${String(minutes % 60)}m`;

  return `${String(minutes)}m`;
}

function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());

  useMountEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE);

    return () => clearInterval(timer);
  });

  return now;
}

const styles = create({
  facts: {
    display: "grid",
    gridTemplateColumns: "auto minmax(0, 1fr)",
    columnGap: space.s4,
    rowGap: space.s1,
    margin: 0,
    maxWidth: 360,
  },
  term: { color: role.contentSecondary },
  status: { minWidth: 0, fontVariantNumeric: "tabular-nums" },
  fact: {
    margin: 0,
    overflowWrap: "anywhere",
    fontFamily: type.fontMono,
    userSelect: "text",
  },
});

function ServerFacts({
  server,
  info,
}: {
  readonly server: ServerState;
  readonly info: ServerInfo | undefined;
}): ReactElement {
  const developer = usePersisted(developerMode);
  const facts: [string, string][] = [
    ["Version", info?.version ?? server.found?.running?.version ?? "—"],
    ["Build", info?.build ?? server.found?.running?.build ?? "—"],
    ["Home", info?.home ?? "—"],
  ];

  if (developer) {
    facts.push(
      ["Socket", info?.home === undefined ? "—" : `${info.home}/server/nyte.sock`],
      [
        "API",
        server.connection.kind !== "open"
          ? "Not connected"
          : `Revision ${String(server.connection.server.revision ?? 0)}, app ${String(api.revision)}`,
      ],
    );
  }

  return (
    <Popover.Root>
      <Popover.Trigger
        render={
          <Button
            variant="ghost"
            size="xs"
            iconOnly
            icon="circle-info"
            aria-label="Server Details"
          />
        }
      />
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={6}>
          <Popover.Popup>
            <dl {...props(text.sm, styles.facts)}>
              {facts.map(([term, fact]) => (
                <Fragment key={term}>
                  <dt {...props(styles.term)}>{term}</dt>
                  <dd {...props(styles.fact)}>{fact}</dd>
                </Fragment>
              ))}
            </dl>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function serverDetail(server: ServerState, info: ServerInfo | undefined, now: number): string {
  switch (server.status) {
    case "starting":
    case "restarting":
    case "unresponsive":
    case "stopped":
      return STATUS_LABEL[server.status];
    case "update":
    case "running": {
      const version = info?.version ?? server.found?.running?.version;
      const uptime =
        info?.started_at === undefined ? undefined : formatUptime(info.started_at, now);

      return [uptime === undefined ? "Running" : `Running for ${uptime}`, version]
        .filter((part) => part !== undefined)
        .join(" · ");
    }
    default: {
      const exhaustive: never = server.status;

      return exhaustive;
    }
  }
}

export function ServerCard({
  server,
  info,
  children,
}: {
  readonly server: ServerState;
  readonly info: ServerInfo | undefined;
  readonly children?: ReactNode;
}): ReactElement {
  const bridge = getShellBridge();
  const now = useMinuteClock();
  const act = useMutation({
    mutationFn: (action: ServerAction) =>
      action === "restart"
        ? bridge.restartServer()
        : action === "stop"
          ? bridge.stopServer()
          : bridge.startServer(),
    onSuccess: () => server.refresh(),
    onError: (cause, action) => {
      server.refresh();
      toast.add({
        type: "error",
        title: `Couldn't ${action} the server.`,
        description: errorMessage(cause),
      });
    },
  });

  const outdated = server.status === "update";
  const busy = act.isPending || server.status === "restarting";
  const controls = bridge.platform !== "web" && shownHost() === null;

  return (
    <SettingsSection>
      <SettingsCardHead
        leading={<NyteAppIcon />}
        title="Nyte Server"
        detail={
          <>
            <Row.Description xstyle={styles.status}>
              {serverDetail(server, info, now)}
            </Row.Description>
            {serverThere(server.status) && <ServerFacts server={server} info={info} />}
          </>
        }
      >
        {controls && server.status === "stopped" && (
          <Button
            variant="solid"
            tone="primary"
            pill
            loading={busy}
            onClick={() => act.mutate("start")}
          >
            Start
          </Button>
        )}
        {controls && server.status !== "stopped" && (
          <>
            <Button
              variant={outdated ? "solid" : "outline"}
              tone={outdated ? "primary" : undefined}
              pill
              disabled={busy}
              onClick={() => act.mutate("restart")}
            >
              {outdated ? "Update Server…" : "Restart…"}
            </Button>
            {server.status !== "unresponsive" && (
              <Button
                variant="outline"
                tone="danger"
                pill
                disabled={busy}
                onClick={() => act.mutate("stop")}
              >
                Stop…
              </Button>
            )}
          </>
        )}
      </SettingsCardHead>
      {outdated && (
        <FactRow
          title="A newer server comes with this version of Nyte"
          detail="Updating is optional"
        />
      )}
      {children}
    </SettingsSection>
  );
}
