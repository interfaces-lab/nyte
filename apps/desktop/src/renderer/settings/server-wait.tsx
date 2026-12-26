import { Button } from "@nyte-ai/ui/button";
import { Loader } from "@nyte-ai/ui/loader";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { useLate } from "../lib/use-late.ts";
import { STATUS_LABEL } from "./server-state.ts";
import type { ServerState } from "./server-state.ts";
import { Empty } from "./usage-parts.tsx";

/** What a page the server fills shows until the server has filled it. */
export function ServerWait({
  server,
  failure,
  onServer,
}: {
  readonly server: ServerState;
  readonly failure: string | undefined;
  readonly onServer: () => void;
}): ReactElement | null {
  const late = useLate();

  if (failure !== undefined) {
    return (
      <div role="alert">
        <Empty title="Couldn't read this page from the server" body={failure} />
      </div>
    );
  }
  if (server.status === "stopped" || server.status === "unresponsive") {
    return (
      <div role="status">
        <Empty
          title="Can't reach the Nyte server"
          body={
            server.status === "stopped"
              ? "It's stopped. Start it to see this page."
              : "It isn't responding. Restart it to see this page."
          }
          action={
            <Button variant="outline" onClick={onServer}>
              Open Nyte Server
            </Button>
          }
        />
      </div>
    );
  }
  if (!late) return null;

  return (
    <div role="status" {...props(text.base, styles.waiting)}>
      <Loader />
      {server.connection.kind === "open" ? "Loading…" : STATUS_LABEL[server.status]}
    </div>
  );
}

const styles = create({
  waiting: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: space.s2,
    paddingBlock: space.s8,
    color: role.contentSecondary,
  },
});
