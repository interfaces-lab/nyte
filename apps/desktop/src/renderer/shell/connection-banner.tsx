import type { Connection, Fit } from "@nyte-ai/sdk/connect";
import { useConnectionState } from "@nyte-ai/sdk/react";
import { Loader } from "@nyte-ai/ui/loader";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { useServerUpdate } from "../update/server-update.ts";

const GRACE_MS = 1000;

export function ConnectionBanner({
  connection,
}: {
  readonly connection: Connection;
}): ReactElement | null {
  const state = useConnectionState(connection);
  const restarting = useServerUpdate()?.kind === "restarting";

  if (restarting) return null;

  switch (state.kind) {
    case "connecting":
      return null;
    case "open":
      return <Misfit fit={state.fit} />;
    case "away":
      return <Reconnecting key={state.since} since={state.since} unstable={state.unstable} />;
    case "refused":
      return <Notice title="The Nyte server refused this connection." detail={state.message} />;
    case "closed":
      return (
        <Notice title="The connection to the Nyte server is closed. Reopen Nyte to reconnect." />
      );
  }
}

function Misfit({ fit }: { readonly fit: Fit }): ReactElement | null {
  switch (fit) {
    case "fits":
      return null;
    case "update_client":
      return (
        <Notice title="This version of Nyte is too old for its server. Update Nyte in Settings." />
      );
    case "update_server":
      return (
        <Notice title="The Nyte server is too old for this version of Nyte. Restart it in Settings." />
      );
    default: {
      const exhaustive: never = fit;

      return exhaustive;
    }
  }
}

function Reconnecting({
  since,
  unstable,
}: {
  readonly since: number;
  readonly unstable: boolean;
}): ReactElement | null {
  const [late, setLate] = useState(() => Date.now() - since >= GRACE_MS);

  useMountEffect(() => {
    const timer = setTimeout(() => setLate(true), since + GRACE_MS - Date.now());

    return () => clearTimeout(timer);
  });

  if (!late) return null;

  return (
    <Notice
      loading
      title="Can’t reach the Nyte server. Reconnecting…"
      detail={unstable ? "It answers, then the connection closes." : undefined}
    />
  );
}

function Notice({
  loading = false,
  title,
  detail,
}: {
  readonly loading?: boolean;
  readonly title: string;
  readonly detail?: string;
}): ReactElement {
  return (
    <div role="status" {...props(text.base, styles.banner)}>
      {loading && <Loader />}
      <span {...props(styles.lines)}>
        <span>{title}</span>
        {detail !== undefined && <span {...props(text.sm, styles.detail)}>{detail}</span>}
      </span>
    </div>
  );
}

const styles = create({
  banner: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: space.s3,
    flexShrink: 0,
    paddingBlock: space.s2,
    color: role.contentPrimary,
  },
  lines: { display: "flex", flexDirection: "column" },
  detail: { color: role.contentSecondary },
});
