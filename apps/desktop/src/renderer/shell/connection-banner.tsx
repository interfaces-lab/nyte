import type { Connection } from "@nyte-ai/sdk/connect";
import { useConnectionState } from "@nyte-ai/sdk/react";
import { Loader } from "@nyte-ai/ui/loader";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";

const GRACE_MS = 1000;

/**
 * Says when the window can't reach its host. A first dial and a loss shorter than a second show
 * nothing; a refused or closed connection shows at once, since nothing retries it.
 */
export function ConnectionBanner({
  connection,
}: {
  readonly connection: Connection;
}): ReactElement | null {
  const state = useConnectionState(connection);

  switch (state.kind) {
    case "connecting":
    case "open":
      return null;
    case "away":
      return <Reconnecting key={state.since} since={state.since} unstable={state.unstable} />;
    case "refused":
      return <Notice title="The host refused this connection." detail={state.message} />;
    case "closed":
      return <Notice title="The connection to the host is closed. Reopen Nyte to reconnect." />;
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
      title="Can’t reach the host. Reconnecting…"
      detail={unstable ? "The host answers, then the connection closes." : undefined}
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
