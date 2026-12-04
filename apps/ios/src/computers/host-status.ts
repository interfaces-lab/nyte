import type { LinkState } from "@nyte-ai/sdk/client";
import { SHARE_LOCATION } from "./connect-copy.ts";
import type { Reachability } from "./network.ts";

export type AwayReason = Extract<LinkState, { readonly kind: "away" }>["reason"];

export type BlockedReason = Extract<LinkState, { readonly kind: "refused" }>["reason"];

/**
 * How the active host stands, the one answer every connection indicator draws. `live` and
 * `syncing` have the host's answer; `syncing` is still loading what the screen shows. `connecting`
 * is the first dial since launch or a host switch. `offline` is this iPhone without a network.
 * `away` is a host that stopped answering, which the SDK keeps redialling. `blocked` needs the
 * person: nothing retries it on its own.
 */
export type HostStatus =
  | { readonly kind: "live" }
  | { readonly kind: "syncing" }
  | { readonly kind: "connecting"; readonly since: number }
  | { readonly kind: "offline"; readonly since: number }
  | {
      readonly kind: "away";
      readonly since: number;
      readonly retryAt: number;
      readonly reason: AwayReason;
    }
  | { readonly kind: "blocked"; readonly reason: BlockedReason };

export interface StatusInput {
  readonly link: LinkState;
  readonly path: Reachability;
  /** Whether what the screen shows is current with the host. */
  readonly fresh: boolean;
  /** When this host's client started dialling. */
  readonly startedAt: number;
}

export function hostStatus({ link, path, fresh, startedAt }: StatusInput): HostStatus {
  if (path.kind === "offline") return { kind: "offline", since: path.since };

  switch (link.kind) {
    case "open":
      return fresh ? { kind: "live" } : { kind: "syncing" };
    case "away":
      return { kind: "away", since: link.since, retryAt: link.retryAt, reason: link.reason };
    case "refused":
      return { kind: "blocked", reason: link.reason };
    case "connecting":
    case "closed":
      return { kind: "connecting", since: startedAt };
    default: {
      const exhaustive: never = link;

      return exhaustive;
    }
  }
}

/** What the person can do about a status: try the host again, or edit or re-pair it. */
export type StatusAction = "retry" | "edit";

/** The glyph a status shows beside its words. */
export type StatusGlyph = "progress" | "offline" | "warning";

export interface StatusCopy {
  /** Whether indicators say anything. Live and syncing say nothing, and a dial or a drop only after a second. */
  readonly shown: boolean;
  readonly title: string;
  /** A short form for a row's trailing text, such as Settings' host row. */
  readonly label: string;
  readonly detail: string | undefined;
  /** When the next automatic try starts, such as "Retrying in 8s". */
  readonly retry: string | undefined;
  readonly action: StatusAction | undefined;
  readonly glyph: StatusGlyph | undefined;
}

/** How long a dial or a drop stays unannounced, so a quick reconnect shows nothing. */
export const STATUS_GRACE_MS = 1000;

/** How long a lost host reads as reconnecting before it reads as unreachable. */
export const UNREACHABLE_MS = 10_000;

/** The wording of `status` for the host named `host`, at `now`. */
export function statusCopy(status: HostStatus, host: string, now: number): StatusCopy {
  switch (status.kind) {
    case "live":
      return quiet("Connected", "Connected");
    case "syncing":
      return quiet("Updating\u2026", "Connected");
    case "connecting":
      return {
        ...quiet(`Connecting to ${host}\u2026`, "Connecting\u2026"),
        shown: now - status.since >= STATUS_GRACE_MS,
        glyph: "progress",
      };
    case "offline":
      return {
        shown: true,
        title: "No internet connection",
        label: "Offline",
        detail: "Nyte reconnects when this iPhone is back online.",
        retry: undefined,
        action: undefined,
        glyph: "offline",
      };
    case "away":
      return awayCopy(status, host, now);
    case "blocked":
      return blockedCopy(status.reason, host);
    default: {
      const exhaustive: never = status;

      return exhaustive;
    }
  }
}

/** Says why an action that needs the host can't run now, or undefined when it can. */
export function hostUnavailableReason(status: HostStatus, host: string): string | undefined {
  switch (status.kind) {
    case "live":
    case "syncing":
      return undefined;
    case "offline":
      return "This iPhone is offline. Try again when it's back online.";
    case "connecting":
    case "away":
    case "blocked":
      return `${host} isn't connected. Try again when it's back.`;
    default: {
      const exhaustive: never = status;

      return exhaustive;
    }
  }
}

/** What a message waiting in the send journal says until the host has it. */
export function queuedSendCopy(host: string): string {
  return `Will send when ${host} is back`;
}

/** What a new chat waiting in the send journal says until the host starts it. */
export function queuedStartCopy(host: string): string {
  return `Will start when ${host} is back`;
}

function quiet(title: string, label: string): StatusCopy {
  return {
    shown: false,
    title,
    label,
    detail: undefined,
    retry: undefined,
    action: undefined,
    glyph: undefined,
  };
}

function awayCopy(
  status: Extract<HostStatus, { readonly kind: "away" }>,
  host: string,
  now: number,
): StatusCopy {
  const away = now - status.since;
  const retry = retryLine(status.retryAt, now);
  const shown = away >= STATUS_GRACE_MS;

  switch (status.reason) {
    case "lost":
      return away < UNREACHABLE_MS
        ? { ...quiet("Reconnecting\u2026", "Reconnecting\u2026"), shown, glyph: "progress" }
        : {
            shown,
            title: `Can\u2019t reach ${host}`,
            label: "Can\u2019t reach",
            detail: "Check that Tailscale is on here and your computer is awake.",
            retry,
            action: "retry",
            glyph: "warning",
          };
    case "restarting":
      return {
        ...quiet(`Nyte is restarting on ${host}\u2026`, "Restarting\u2026"),
        shown,
        glyph: "progress",
      };
    case "replacing":
      return {
        ...quiet(`Nyte is updating on ${host}\u2026`, "Updating Nyte\u2026"),
        shown,
        glyph: "progress",
      };
    case "stopping":
      return {
        shown,
        title: `Nyte stopped on ${host}`,
        label: "Stopped",
        detail: "Open Nyte on your computer.",
        retry,
        action: "retry",
        glyph: "warning",
      };
    default: {
      const exhaustive: never = status.reason;

      return exhaustive;
    }
  }
}

function blockedCopy(reason: BlockedReason, host: string): StatusCopy {
  const blocked = { shown: true, retry: undefined, glyph: "warning" } as const;

  switch (reason) {
    case "auth":
      return {
        ...blocked,
        title: "Not allowed",
        label: "Not allowed",
        detail: `${host} turned this iPhone away. Sign in to Tailscale here with the same account, or turn off Only my Tailscale account can connect in Nyte › ${SHARE_LOCATION}.`,
        action: "edit",
      };
    case "other-host":
      return {
        ...blocked,
        title: "Another Nyte answered",
        label: "Another host",
        detail: `A different Nyte answers at ${host}'s address. Scan its pairing code to reach it.`,
        action: "edit",
      };
    case "update-host":
      return {
        ...blocked,
        title: `Update Nyte on ${host}`,
        label: "Update needed",
        detail: `${host} runs an older Nyte than this iPhone.`,
        action: "retry",
      };
    case "update-client":
      return {
        ...blocked,
        title: "Update Nyte on this iPhone",
        label: "Update needed",
        detail: `${host} runs a newer Nyte than this iPhone.`,
        action: undefined,
      };
    default: {
      const exhaustive: never = reason;

      return exhaustive;
    }
  }
}

function retryLine(retryAt: number, now: number): string {
  const seconds = Math.ceil((retryAt - now) / 1000);

  return seconds > 0 ? `Retrying in ${String(seconds)}s` : "Retrying\u2026";
}
