import type { Connection } from "@nyte-ai/sdk/connect";
import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import { Button } from "@nyte-ai/ui/button";
import { Popover } from "@nyte-ai/ui/popover";
import { Row } from "@nyte-ai/ui/row";
import { intent } from "@nyte-ai/ui/surface-theme";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { Fragment, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { usePersisted } from "../lib/persisted.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { useFinishUpdate } from "../sidebar/finish-update.tsx";
import { waitSentence } from "../sidebar/server-update.ts";
import { developerMode } from "./general.tsx";
import { NyteAppIcon } from "./app-icon.tsx";
import { SettingsCardHead, SettingsSection } from "./rows.tsx";
import type { ServerState, ServerStatus } from "./server-state.ts";
import { losesWork, readServerWork, workSentence } from "./server-work.ts";

/** What `server.watch` says of the running server. */
export interface ServerInfo {
  readonly version: string;
  readonly build: string;
  /** The home folder of the user the server runs as. */
  readonly home?: string;
  /** When the server started, as an ISO 8601 time. Only a server that reports it sends it. */
  readonly started_at?: string;
}

type ServerAction = "restart" | "stop" | "start";

const MINUTE = 60_000;

/**
 * How long the server has run at `now`, in its two largest units: "15h 57m", "3d 4h", "12m".
 * Returns `undefined` when `startedAt` isn't a readable time.
 */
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
  dot: {
    width: space.s1_5,
    height: space.s1_5,
    flexShrink: 0,
    marginInlineEnd: space.s0_5,
    borderRadius: radius.pill,
    backgroundColor: role.contentTertiary,
  },
  dotLit: { backgroundColor: role.contentAccent },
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
    ["Version", info?.version ?? server.drift?.running?.version ?? "—"],
    ["Build", info?.build ?? server.drift?.running?.build ?? "—"],
    ["Home", info?.home ?? "—"],
  ];

  if (developer) {
    facts.push(
      ["Socket", info?.home === undefined ? "—" : `${info.home}/server/nyte.sock`],
      [
        "API",
        server.connection.kind !== "open"
          ? "Not connected"
          : server.connection.sameSchema
            ? "Same as this app"
            : "Another version",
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

function serverDetail(
  server: ServerState,
  info: ServerInfo | undefined,
  now: number,
  providerName: (provider: string) => string,
): string {
  switch (server.status) {
    case "update":
      return server.update?.kind === "waiting"
        ? waitSentence(server.update.on, providerName)
        : "Finishing the update…";
    case "starting":
      return "Connecting…";
    case "stopped":
      return "Stopped";
    case "running": {
      const version = info?.version ?? server.drift?.running?.version;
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

const PENDING: Readonly<Record<ServerAction, string>> = {
  restart: "Restarting…",
  stop: "Stopping…",
  start: "Starting…",
};

/** The server's status as a dot: lit while it runs, in the primary tone when an update waits. */
export function ServerStatusDot({ status }: { readonly status: ServerStatus }): ReactElement {
  return (
    <span
      aria-hidden="true"
      {...props(
        status === "update" ? intent.primary : intent.success,
        styles.dot,
        status !== "stopped" && styles.dotLit,
      )}
    />
  );
}

/**
 * The card at the top of the Server page: the app's icon, how long the server has run and on which
 * build, and Restart, Stop or Start, over the rows in `children`. Restart and Stop ask first only
 * when the server says work would be lost. While the server has an update to finish, the card says
 * what it waits for instead, with Finish Now in Restart's place. `providerName` names the providers
 * in the questions and the wait.
 */
export function ServerCard({
  connection,
  server,
  info,
  providerName,
  children,
}: {
  readonly connection: Connection;
  readonly server: ServerState;
  readonly info: ServerInfo | undefined;
  readonly providerName: (provider: string) => string;
  readonly children?: ReactNode;
}): ReactElement {
  const bridge = getShellBridge();
  const now = useMinuteClock();
  const [asking, setAsking] = useState<{
    readonly action: "restart" | "stop";
    readonly sentence: string;
  }>();
  const [weighing, setWeighing] = useState(false);

  const act = useMutation({
    mutationFn: (action: ServerAction) =>
      action === "restart"
        ? bridge.restartServer()
        : action === "stop"
          ? bridge.stopServer()
          : bridge.startServer(),
    onSuccess: () => {
      setAsking(undefined);
      server.refresh();
    },
    onError: (cause, action) => {
      setAsking(undefined);
      server.refresh();
      toast.add({
        type: "error",
        title: `Couldn't ${action} the server: ${errorMessage(cause)}`,
      });
    },
  });

  const weigh = (action: "restart" | "stop"): void => {
    setWeighing(true);
    void readServerWork(connection).then((work) => {
      setWeighing(false);
      if (work !== undefined && !losesWork(work)) act.mutate(action);
      else setAsking({ action, sentence: workSentence(work, providerName) });
    });
  };

  const finish = useFinishUpdate({ connection, update: server.update, providerName });
  const waiting = server.status === "update" && server.update?.kind === "waiting";
  const busy = act.isPending || weighing || finish.busy || server.update?.kind === "restarting";
  const web = bridge.platform === "web";

  return (
    <SettingsSection>
      <SettingsCardHead
        leading={<NyteAppIcon />}
        title="Nyte Server"
        detail={
          <>
            <ServerStatusDot status={server.status} />
            <Row.Description xstyle={styles.status}>
              {act.isPending && act.variables !== undefined
                ? PENDING[act.variables]
                : serverDetail(server, info, now, providerName)}
            </Row.Description>
            {server.status !== "stopped" && <ServerFacts server={server} info={info} />}
          </>
        }
      >
        {!web && server.status === "stopped" && (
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
        {!web && server.status !== "stopped" && (
          <>
            {waiting ? (
              <Button
                variant="solid"
                tone="primary"
                pill
                loading={finish.busy}
                disabled={busy}
                onClick={finish.press}
              >
                {finish.label}
              </Button>
            ) : (
              <Button variant="outline" pill disabled={busy} onClick={() => weigh("restart")}>
                Restart…
              </Button>
            )}
            <Button
              variant="outline"
              tone="danger"
              pill
              disabled={busy}
              onClick={() => weigh("stop")}
            >
              Stop…
            </Button>
          </>
        )}
      </SettingsCardHead>
      {children}
      {finish.dialog}
      {asking !== undefined && (
        <ConfirmDialog
          open
          pending={act.isPending}
          error={undefined}
          title={asking.action === "restart" ? "Restart Nyte Server?" : "Stop Nyte Server?"}
          description={asking.sentence}
          confirmLabel={asking.action === "restart" ? "Restart" : "Stop"}
          onClose={() => setAsking(undefined)}
          onConfirm={() => act.mutate(asking.action)}
        />
      )}
    </SettingsSection>
  );
}
