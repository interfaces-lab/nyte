import type { Connection } from "@nyte-ai/sdk/connect";
import { useConnectionState } from "@nyte-ai/sdk/react";
import { Button } from "@nyte-ai/ui/button";
import { Loader } from "@nyte-ai/ui/loader";
import { gap, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { Empty } from "../settings/usage-parts.tsx";

const LATE_MS = 1000;

const CONNECT_MS = 15_000;

function connected(connection: Connection): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const look = (): void => {
    if (connection.state.get().kind === "open") resolve();
  };
  const stop = connection.state.subscribe(look);
  const timer = setTimeout(() => {
    const state = connection.state.get();

    reject(new Error(state.kind === "away" ? state.reason : "The server didn't answer."));
  }, CONNECT_MS);

  look();

  return promise.finally(() => {
    stop();
    clearTimeout(timer);
  });
}

/** Stands in for onboarding until the server has said what there is to ask. */
export function Waiting({ connection }: { readonly connection: Connection }): ReactElement | null {
  const open = useConnectionState(connection, (state) => state.kind === "open");
  const [late, setLate] = useState(false);
  const [failure, setFailure] = useState<string>();
  const start = useMutation({
    mutationFn: async () => {
      await getShellBridge().startServer();
      connection.resume();
      await connected(connection);
    },
    onError: (cause) => setFailure(errorMessage(cause)),
  });
  const reach = (): void => {
    setFailure(undefined);
    start.mutate();
  };

  useMountEffect(() => {
    const timer = setTimeout(() => {
      setLate(true);
      if (connection.state.get().kind !== "open") reach();
    }, LATE_MS);

    return () => clearTimeout(timer);
  });

  if (!late) return null;

  return (
    <div {...props(styles.center)}>
      {failure !== undefined && !open ? (
        <div role="alert">
          <Empty
            title="Can't reach the Nyte server"
            body={failure}
            action={
              <Button variant="solid" tone="primary" onClick={reach}>
                Try Again
              </Button>
            }
          />
        </div>
      ) : (
        <span role="status" {...props(text.base, styles.waiting)}>
          <Loader />
          {open ? "Loading…" : "Starting the Nyte server…"}
        </span>
      )}
    </div>
  );
}

const styles = create({
  center: {
    display: "flex",
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: space.s6,
  },
  waiting: {
    display: "flex",
    alignItems: "center",
    gap: gap.controls,
    color: role.contentSecondary,
  },
});
