import type { Connection } from "@nyte-ai/sdk/connect";
import type { IdTerminal } from "@nyte-ai/sdk/server";
import { first } from "@nyte-ai/sdk/server";

export const LANE_RESET = 4012;

export async function holdsTerminal(
  connection: Pick<Connection, "watch">,
  terminal: IdTerminal,
): Promise<boolean> {
  const listed = await first(connection, "terminals.watch", {});

  return listed.terminals.some((entry) => entry.id === terminal);
}

/** Whether a terminal's shell went with an earlier server, which left nothing of its screen. */
export async function endedWithServer(
  connection: Pick<Connection, "watch">,
  terminal: IdTerminal,
  signal: AbortSignal,
): Promise<boolean> {
  const listed = await first(connection, "terminals.watch", {}, { signal });

  return listed.terminals.some(
    (entry) =>
      entry.id === terminal && entry.exit !== undefined && entry.exit.code === undefined,
  );
}
