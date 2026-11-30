import { useMutation } from "@tanstack/react-query";
import { toast } from "@nyte-ai/ui/toast";
import type { HostProcess } from "../contract/bridge.ts";
import { errorMessage } from "../contract/errors.ts";
import { nyte } from "../contract/nyte.ts";

const MINUTE_MS = 60_000;

type HostAction = "restart" | "stop" | "start";

function uptime(startedAt: number, now: number): string {
  const minutes = Math.floor((now - startedAt) / MINUTE_MS);

  if (minutes < 1) return "Running for less than a minute";
  const hours = Math.floor(minutes / 60);

  if (hours < 1) return `Running for ${String(minutes)}m`;

  return hours < 24
    ? `Running for ${String(hours)}h ${String(minutes % 60)}m`
    : `Running for ${String(Math.floor(hours / 24))}d ${String(hours % 24)}h`;
}

export function hostDetail(state: HostProcess | undefined, now: number): string {
  switch (state?.kind) {
    case undefined:
      return "Checking…";
    case "restarting":
      return "Restarting…";
    case "offline":
      return "Not running";
    case "current":
    case "stale":
      return `Version ${state.version} · ${state.startedAt === null ? "Running" : uptime(state.startedAt, now)}`;
    default: {
      const _exhaustive: never = state;

      return _exhaustive;
    }
  }
}

export function useHostProcessAction() {
  return useMutation({
    mutationFn: async (action: HostAction) =>
      action === "start"
        ? nyte.host.hostProcess?.start()
        : nyte.host.hostProcess?.confirm({ action }),
    onError: (cause, action) =>
      toast.add({
        type: "error",
        title: `Couldn't ${action} Nyte Host: ${errorMessage(cause)}`,
        id: "host-process",
      }),
  });
}
