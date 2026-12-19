import type { SFSymbol } from "expo-symbols";
import type { ConnectionState, RefusedReason } from "@nyte-ai/sdk/connect";
import type { Reachability } from "./network.ts";
import type { TailnetGate } from "./tailnet-gate.ts";
import { DEVICE } from "../ui/device.ts";

/**
 * Why a host won't connect until someone acts: the server refused this iPhone, or this iPhone's
 * own node on the tailnet needs a sign-in, an admin's approval, or a fresh start after it stopped.
 */
export type BlockedReason =
  | RefusedReason
  | "tailscale-sign-in"
  | "tailscale-approval"
  | "tailscale-stopped";

/**
 * How the active host stands, the one answer every connection indicator draws. `live` and
 * `syncing` have the host's answer; `syncing` is still loading what the screen shows. `connecting`
 * is the first dial since launch or a host switch, unannounced for its first second. `offline` is
 * this iPhone without a network. `away` is a host that stopped answering, which the connection
 * keeps redialling: `unreachable` once it has been gone a while, `unstable` when the host kept
 * closing the connection soon after it opened. `blocked` needs the person: nothing retries it on
 * its own.
 */
export type HostStatus =
  | { readonly kind: "live" }
  | { readonly kind: "syncing" }
  | { readonly kind: "connecting"; readonly shown: boolean }
  | { readonly kind: "offline" }
  | { readonly kind: "away"; readonly phase: "reconnecting" | "unreachable" | "unstable" }
  | { readonly kind: "blocked"; readonly reason: BlockedReason };

/**
 * The host as the connection, the network and the tailnet say it stands this instant, with no
 * grace: a drop reads `away` at once. A host that answers is live whatever the network path or the
 * tailnet says, since a VPN reconfiguring reports the path unsatisfied for a moment.
 */
export function rawStatus(
  state: ConnectionState,
  path: Reachability,
  tailnet: TailnetGate,
): HostStatus {
  if (state.kind === "open") return { kind: "live" };
  if (path.kind === "offline") return { kind: "offline" };

  switch (tailnet.kind) {
    case "ready":
      break;
    case "starting":
      return { kind: "connecting", shown: true };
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

  switch (state.kind) {
    case "away":
      return { kind: "away", phase: state.unstable ? "unstable" : "reconnecting" };
    case "refused":
      return { kind: "blocked", reason: state.reason };
    case "connecting":
    case "closed":
      return { kind: "connecting", shown: true };
    default: {
      const exhaustive: never = state;

      return exhaustive;
    }
  }
}

/** Whether indicators announce `status`. Live and syncing say nothing, nor does a dial's first second. */
export function statusShown(status: HostStatus): boolean {
  return status.kind === "connecting"
    ? status.shown
    : status.kind !== "live" && status.kind !== "syncing";
}

/**
 * Whether the host may answer any moment: live, syncing, a first dial or a redial still in its
 * grace. A screen with nothing saved keeps its placeholder then; its empty state is for a host
 * that is gone or needs the person.
 */
export function awaitingHost(status: HostStatus): boolean {
  switch (status.kind) {
    case "live":
    case "syncing":
    case "connecting":
      return true;
    case "away":
      return status.phase === "reconnecting";
    case "offline":
    case "blocked":
      return false;
    default: {
      const exhaustive: never = status;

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

const SAVED_STAY = "Your saved chats stay readable.";

/** The wording of `status` for the host named `host`. */
export function statusCopy(status: HostStatus, host: string): StatusCopy {
  switch (status.kind) {
    case "live":
      return quiet("Connected", "Connected");
    case "syncing":
      return quiet("Updating\u2026", "Connected");
    case "connecting":
      return {
        ...quiet(`Connecting to ${host}\u2026`, "Connecting\u2026"),
        shown: status.shown,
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
      switch (status.phase) {
        case "reconnecting":
          return {
            ...quiet(`Reconnecting to ${host}\u2026`, "Reconnecting\u2026"),
            shown: true,
            glyph: "progress",
          };
        case "unreachable":
          return {
            ...quiet(`Can\u2019t reach ${host}`, "Can\u2019t reach"),
            shown: true,
            detail: `${host} didn\u2019t answer. Check that Tailscale is on here and ${host} is awake with Nyte running. ${SAVED_STAY}`,
            glyph: "warning",
          };
        case "unstable":
          return {
            ...quiet(`Connection to ${host} keeps dropping`, "Keeps dropping"),
            shown: true,
            detail: `${host} answers, then the connection closes. Nyte keeps reconnecting on its own. ${SAVED_STAY}`,
            glyph: "warning",
          };
        default: {
          const exhaustive: never = status.phase;

          return exhaustive;
        }
      }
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

const MAC_MODELS = [
  ["macbook", "laptopcomputer"],
  ["macmini", "macmini"],
  ["macstudio", "macstudio"],
  ["macpro", "macpro.gen3"],
  ["imac", "desktopcomputer"],
] as const satisfies readonly (readonly [string, SFSymbol])[];

/** The host's kind of computer, guessed from the name its server gives, if it gave one yet. */
export function machineSymbol(server: string | undefined): SFSymbol {
  const model = server?.toLowerCase().replaceAll(/[^a-z]/g, "") ?? "";

  return MAC_MODELS.find(([word]) => model.includes(word))?.[1] ?? "desktopcomputer";
}

/** What a message waiting in the outbox says until the host has it. */
export function queuedSendCopy(host: string): string {
  return `Will send when ${host} is back`;
}

function quiet(title: string, label: string): StatusCopy {
  return { shown: false, title, headline: title, label, detail: undefined, glyph: undefined };
}

function blockedCopy(reason: BlockedReason, host: string): StatusCopy {
  const blocked = { shown: true, glyph: "blocked" } as const;

  switch (reason) {
    case "unpaired":
      return {
        ...blocked,
        title: `Pair with ${host} again to reconnect`,
        headline: "Not paired",
        label: "Not paired",
        detail: `${host} doesn\u2019t know this ${DEVICE} anymore. It was removed on ${host}, or this ${DEVICE} signed in to Tailscale again. ${SAVED_STAY}`,
      };
    case "other-server":
      return {
        ...blocked,
        title: `Pair with ${host} again to reconnect`,
        headline: "Another Nyte answered",
        label: "Another server",
        detail: `A different Nyte answers at ${host}\u2019s address.`,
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

/** What an empty screen says when there is no usable local copy. Setup issues need different guidance from a temporary loss of contact with the Mac. */
export function missingContentCopy(
  resource: MissingContent,
  status: HostStatus,
  host: string,
  copy: StatusCopy,
): { readonly title: string; readonly detail: string | undefined } {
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

  const title =
    resource === "chat"
      ? `Chat not saved on this ${DEVICE}`
      : resource === "chats"
        ? `No chats saved on this ${DEVICE}`
        : `No folders saved on this ${DEVICE}`;

  return status.kind === "offline"
    ? {
        title,
        detail: `Connect to Wi-Fi or cellular data. Nyte will reconnect to ${host} automatically.`,
      }
    : { title, detail: `Nyte will reconnect when ${host} is back on Tailscale.` };
}
