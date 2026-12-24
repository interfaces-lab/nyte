import type { IdChat, IdRun, Params } from "@nyte-ai/sdk/server";

export interface ObservationServer {
  supports(method: "runs.send_observation"): boolean;
  call(method: "runs.send_observation", params: Params<"runs.send_observation">): Promise<unknown>;
}

export function observationSender(
  server: ObservationServer,
  chat: IdChat,
): ((run: IdRun) => Promise<void>) | undefined {
  if (!server.supports("runs.send_observation")) return undefined;

  return async (run) => {
    await server.call("runs.send_observation", {
      chat,
      run,
      id: `entry_${crypto.randomUUID()}`,
    });
  };
}
