import type { Connection } from "@nyte-ai/sdk/connect";
import { Banner } from "@nyte-ai/ui/banner";
import { Button } from "@nyte-ai/ui/button";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { openSettings } from "../settings/open-settings.ts";
import { useServerUpdate } from "../update/server-update.ts";

const GRACE_MS = 1000;
const TRYING_MS = 800;

/** Says over the status bar that the window can't work with its server, whatever else is hidden. */
export function ConnectionNotice({
  connection,
}: {
  readonly connection: Connection;
}): ReactElement {
  const state = useSyncExternalStore(connection.state.subscribe, connection.state.get);
  const restarting = useServerUpdate()?.kind === "restarting";

  return (
    <div role="status">
      {state.kind === "away" && restarting && (
        <Banner tone="warning">The Nyte server is restarting…</Banner>
      )}
      {state.kind === "away" && !restarting && (
        <Away key={state.since} connection={connection} since={state.since} />
      )}
      {state.kind === "refused" && (
        <Banner tone="danger" icon="triangle-alert">
          {state.message}
        </Banner>
      )}
      {state.kind === "open" && state.fit === "update_server" && (
        <Misfit page="server">
          The Nyte server is too old for this version of Nyte. Restart it in Settings.
        </Misfit>
      )}
      {state.kind === "open" && state.fit === "update_client" && (
        <Misfit page="general">
          This version of Nyte is too old for its server. Update Nyte in Settings.
        </Misfit>
      )}
    </div>
  );
}

function Misfit({
  page,
  children,
}: {
  readonly page: "server" | "general";
  readonly children: string;
}): ReactElement {
  return (
    <Banner
      tone="warning"
      icon="triangle-alert"
      action={
        <Button size="sm" variant="outline" onClick={() => openSettings(page)}>
          Open Settings
        </Button>
      }
    >
      {children}
    </Banner>
  );
}

function Away({
  connection,
  since,
}: {
  readonly connection: Connection;
  readonly since: number;
}): ReactElement | null {
  const [late, setLate] = useState(() => Date.now() - since >= GRACE_MS);
  const next = useSyncExternalStore(connection.retry.subscribe, connection.retry.get);

  useMountEffect(() => {
    const timer = setTimeout(() => setLate(true), since + GRACE_MS - Date.now());

    return () => clearTimeout(timer);
  });

  if (!late) return null;

  return (
    <Banner
      tone="warning"
      icon="triangle-alert"
      action={<RetryButton connection={connection} />}
    >
      The Nyte server is away.{" "}
      <span aria-hidden="true">
        {next === undefined ? "Trying again…" : <Countdown key={next} until={next} />}
      </span>
    </Banner>
  );
}

function Countdown({ until }: { readonly until: number }): string {
  const left = (): number => Math.max(1, Math.ceil((until - Date.now()) / 1000));
  const [seconds, setSeconds] = useState(left);

  useMountEffect(() => {
    const timer = setInterval(() => setSeconds(left()), 250);

    return () => clearInterval(timer);
  });

  return `Trying again in ${String(seconds)} s.`;
}

function RetryButton({ connection }: { readonly connection: Connection }): ReactElement {
  const [trying, setTrying] = useState(false);

  return (
    <Button
      size="sm"
      variant="outline"
      loading={trying}
      onClick={() => {
        setTrying(true);
        setTimeout(() => setTrying(false), TRYING_MS);
        connection.wake();
      }}
    >
      Retry
    </Button>
  );
}
