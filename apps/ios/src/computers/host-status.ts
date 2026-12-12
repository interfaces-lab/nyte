import type { LinkState } from "@nyte-ai/sdk/client";
import type { Reachability } from "./network.ts";
import type { TailnetGate } from "./tailnet-gate.ts";
import { DEVICE } from "../ui/device.ts";

export type AwayReason = Extract<LinkState, { readonly kind: "away" }>["reason"];

/**
 * Why a host won't connect until someone acts: what the host refused, or this iPhone's own node on
 * the tailnet, which needs a sign-in, an admin's approval, or a fresh start after it stopped.
 */
export type BlockedReason =
  | Extract<LinkState, { readonly kind: "refused" }>["reason"]
  | "tailscale-sign-in"
  | "tailscale-approval"
  | "tailscale-stopped";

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
  /** What the route to the host waits on. A host that answers is live whatever it says. */
  readonly tailnet: TailnetGate;
}

export function hostStatus({ link, path, fresh, startedAt, tailnet }: StatusInput): HostStatus {
  if (path.kind === "offline") return { kind: "offline", since: path.since };

  if (link.kind !== "open") {
    switch (tailnet.kind) {
      case "ready":
        break;
      case "starting":
        return { kind: "connecting", since: startedAt };
      case "signIn":
        return { kind: "blocked", reason: "tailscale-sign-in" };
      case "approval":
        return { kind: "blocked", reason: "tailscale-approval" };
      case "stopped":
        return { kind: "blocked", reason: "tailscale-stopped" };
      default: {
        const exhaustive: never = tailnet;

        return exhaustive;
      }
    }
  }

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

/** The connection sheet’s symbol and the banner’s tone. */
export type StatusIcon = "progress" | "offline" | "warning" | "blocked";

export interface StatusCopy {
  /** Whether indicators say anything. Live and syncing say nothing, and a dial or a drop only after a second. */
  readonly shown: boolean;
  /** The status line's words, such as "Offline" or "Reconnecting to Studio…". */
  readonly title: string;
  /** The Connection sheet's headline, such as "You’re offline". */
  readonly headline: string;
  /** A short form for a row's trailing text, such as Settings' host row. */
  readonly label: string;
  readonly detail: string | undefined;
  readonly glyph: StatusIcon | undefined;
}

/** How long a dial or a drop stays unannounced, so a quick reconnect shows nothing. */
export const STATUS_GRACE_MS = 1000;

/** How long a lost host reads as reconnecting before it reads as unreachable. */
export const UNREACHABLE_MS = 10_000;

const SAVED_STAY = "Your saved chats stay readable.";

/** The wording of `status` for the host named `host`, at `now`, as Paper's Connection status table has it. */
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
        title: `This ${DEVICE} is offline`,
        headline: "You\u2019re offline",
        label: "Offline",
        detail: `This ${DEVICE} has no internet connection. Nyte reconnects to ${host} on its own when it\u2019s back. ${SAVED_STAY}`,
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
      return `This ${DEVICE} is offline.`;
    case "connecting":
    case "away":
    case "blocked":
      return `${host} isn’t connected.`;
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
    headline: title,
    label,
    detail: undefined,
    glyph: undefined,
  };
}

function awayCopy(
  status: Extract<HostStatus, { readonly kind: "away" }>,
  host: string,
  now: number,
): StatusCopy {
  const away = now - status.since;
  const shown = away >= STATUS_GRACE_MS;
  const working = (title: string, label: string): StatusCopy => ({
    ...quiet(title, label),
    shown,
    glyph: "progress",
  });

  switch (status.reason) {
    case "lost":
      return away < UNREACHABLE_MS
        ? working(`Reconnecting to ${host}\u2026`, "Reconnecting\u2026")
        : {
            ...quiet(`Can\u2019t reach ${host}`, "Can\u2019t reach"),
            shown,
            detail: `${host} didn\u2019t answer. Check that Tailscale is on here and ${host} is awake. ${SAVED_STAY}`,
            glyph: "warning",
          };
    case "restarting":
      return working(`Nyte is restarting on ${host}\u2026`, "Restarting\u2026");
    case "replacing":
      return working(`Nyte is updating on ${host}\u2026`, "Updating Nyte\u2026");
    case "stopping":
      return {
        ...quiet(`Nyte stopped on ${host}`, "Stopped"),
        shown,
        detail: `Open Nyte on ${host}. ${SAVED_STAY}`,
        glyph: "warning",
      };
    default: {
      const exhaustive: never = status.reason;

      return exhaustive;
    }
  }
}

function blockedCopy(reason: BlockedReason, host: string): StatusCopy {
  const blocked = { shown: true, glyph: "blocked" } as const;

  switch (reason) {
    case "auth":
      return {
        ...blocked,
        title: `Sign in to Tailscale to reach ${host}`,
        headline: "Not allowed",
        label: "Not allowed",
        detail: `${host} turned this ${DEVICE} away.`,
      };
    case "other-host":
      return {
        ...blocked,
        title: `Pair with ${host} again to reconnect`,
        headline: "Another Nyte answered",
        label: "Another host",
        detail: `A different Nyte answers at ${host}\u2019s address.`,
      };
    case "update-host":
      return {
        ...blocked,
        title: `Update Nyte on ${host} to reconnect`,
        headline: `${host} needs a newer Nyte`,
        label: "Update needed",
        detail: `${host} answered, but its Nyte is older than this app.`,
      };
    case "update-client":
      return {
        ...blocked,
        title: `Update Nyte on this ${DEVICE} to reconnect`,
        headline: `This ${DEVICE} needs a newer Nyte`,
        label: "Update needed",
        detail: `${host} answered, but its Nyte is newer than this app.`,
      };
    case "tailscale-sign-in":
      return {
        ...blocked,
        title: "Tailscale sign-in required",
        headline: "Sign in to Tailscale",
        label: "Sign in",
        detail: `Nyte reaches ${host} over your tailnet. Sign in with the Tailscale account ${host} uses. ${SAVED_STAY}`,
      };
    case "tailscale-approval":
      return {
        ...blocked,
        title: "Waiting for device approval",
        headline: "Waiting for approval",
        label: "Needs approval",
        detail: `Your tailnet asks an admin to approve new devices. Once this ${DEVICE} is approved, Nyte connects to ${host} on its own. ${SAVED_STAY}`,
      };
    case "tailscale-stopped":
      return {
        ...blocked,
        title: "Tailscale stopped in Nyte",
        headline: "Tailscale stopped",
        label: "Tailscale stopped",
        detail: `Nyte can\u2019t reach ${host} until Tailscale runs again. ${SAVED_STAY}`,
      };
    default: {
      const exhaustive: never = reason;

      return exhaustive;
    }
  }
}

export type MissingContent = "chats" | "chat" | "folders";

/** Only shown when there is no usable local copy. Setup issues need different guidance
 * from a temporary loss of contact with the Mac. */
export function missingContentCopy(
  resource: MissingContent,
  status: HostStatus,
  host: string,
  copy: StatusCopy,
) {
  if (status.kind === "blocked") {
    if (status.reason === "tailscale-approval") {
      return {
        title: "Waiting for your admin",
        detail: `Ask your Tailscale admin to approve this ${DEVICE}. Nyte will connect automatically.`,
      };
    }
    if (status.reason === "tailscale-sign-in") {
      return {
        title: "Connect through Nyte",
        detail: `Sign in with the Tailscale account used on ${host}. No separate VPN app is needed.`,
      };
    }
    return { title: copy.headline, detail: copy.detail };
  }

  if (status.kind === "live" || status.kind === "syncing" || copy.glyph === "progress") {
    return { title: `Loading ${resource}`, detail: `Waiting for a reply from ${host}.` };
  }

  const title =
    resource === "chat"
      ? `Chat not saved on this ${DEVICE}`
      : resource === "chats"
        ? `No chats saved on this ${DEVICE}`
        : `No folders saved on this ${DEVICE}`;
  if (status.kind === "offline") {
    return {
      title,
      detail: `Connect to Wi-Fi or cellular data. Nyte will reconnect to ${host} automatically.`,
    };
  }
  return {
    title,
    detail:
      status.kind === "away" && status.reason === "stopping"
        ? `Open Nyte on ${host}. It will reconnect automatically.`
        : `Nyte will reconnect when ${host} is back on Tailscale.`,
  };
}
