import type { SdkError } from "@nyte-ai/sdk";
import type { SFSymbol } from "expo-symbols";
import type { BlockedReason } from "./host-status.ts";
import type { TailnetRoute } from "./tailnet-gate.ts";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Expo autolinks local modules from modules/, and the app imports them by path
import type { TailnetStatus } from "../../modules/nyte-tailscale/src/nyte-tailscale.ts";
import { DEVICE } from "../ui/device.ts";

export type ConnectFailure =
  | { readonly kind: "refused" }
  | { readonly kind: "silent"; readonly address: string }
  | { readonly kind: "wrongServer"; readonly address: string }
  | { readonly kind: "mismatch"; readonly address: string }
  | { readonly kind: "notSaved" }
  | { readonly kind: "unexpected"; readonly detail: string }
  | { readonly kind: "signIn" }
  | { readonly kind: "approval" }
  | { readonly kind: "tailnetStopped"; readonly message: string }
  | { readonly kind: "cancelled" };

/** A failure the person sees. A cancelled attempt is one they stopped, so it says nothing. */
export type ShownFailure = Exclude<ConnectFailure, { readonly kind: "cancelled" }>;

export interface ConnectCopy {
  readonly title: string;
  readonly body: string;
}

/** What to do about a blocked host, beside the symbol of the device to do it on. */
export interface FixCopy extends ConnectCopy {
  readonly symbol: SFSymbol;
}

export const SHARE_LOCATION = "Settings › Remote Access";

export const PAIR_COPY: ConnectCopy = {
  title: "Pair with Your Computer",
  body: `On your computer, open Nyte › ${SHARE_LOCATION} and choose Pair Device. Then scan the code it shows.`,
};

export const ADD_HOST_HINT = `Enter the Remote Address from Nyte › ${SHARE_LOCATION} on your computer.`;

/** What the Add Host form says about reaching the computer, on each route. */
export function tailnetHint(route: TailnetRoute): string {
  return route === "builtIn"
    ? `Nyte signs this ${DEVICE} in to Tailscale itself. Use the account your computer uses.`
    : `This ${DEVICE} needs the Tailscale app on, signed in to the same tailnet.`;
}

/** The route choices, as the connect form and Settings word them. */
export const ROUTE_CHOICES = [
  { value: "builtIn", label: "Nyte" },
  { value: "app", label: "Tailscale App" },
] as const satisfies readonly { readonly value: TailnetRoute; readonly label: string }[];

export const ROUTE_FOOTER = `Nyte can join your tailnet itself, so this ${DEVICE} needs no Tailscale app. Choose Tailscale App to connect through its VPN instead.`;

/** This iPhone's own node in a word or two, as Settings shows it. */
export function nodeStatusLabel(status: TailnetStatus): string {
  switch (status.state) {
    case "stopped":
      return "Off";
    case "starting":
      return "Starting\u2026";
    case "needsLogin":
      return "Not signed in";
    case "needsApproval":
      return "Waiting for approval";
    case "running":
      return "Connected";
    case "error":
      return "Stopped";
    default: {
      const exhaustive: never = status;

      return exhaustive;
    }
  }
}

/** Settings' Tailscale row: the route, or the node's status when the route is Nyte's own. */
export function tailnetRowLabel(route: TailnetRoute, status: TailnetStatus): string {
  return route === "app" ? "Tailscale App" : nodeStatusLabel(status);
}

export const SIGN_OUT_CONFIRM: ConnectCopy = {
  title: "Sign out of Tailscale?",
  body: "Nyte can’t reach your computers until you sign in again. They keep running.",
};

export const SCAN_HINT = "Point at the pairing code on your computer";

export const INVALID_CODE = "That’s not a Nyte pairing code";

export const CAMERA_OFF: ConnectCopy = {
  title: "Camera access is off",
  body: "Allow the camera to scan, or type the address.",
};

export const NO_CAMERA: ConnectCopy = {
  title: "No camera on this device",
  body: "Use Connect Manually and enter its Remote Address instead.",
};

export const HOSTS_FOOTER =
  "Tap a host to switch to it. Swipe left on a host to edit or forget it.";

export const PROJECTS_FOOTER = "Tap a project to start a new agent in it.";

export function forgetConfirm(name: string): ConnectCopy {
  return {
    title: `Forget ${name}?`,
    body: `This ${DEVICE} stops showing its agents and clears what it saved. They keep running on ${name}.`,
  };
}

/** The "To fix" step the Connection sheet shows for a host that won't connect until someone acts. */
export function blockedFix(reason: BlockedReason, host: string, route: TailnetRoute): FixCopy {
  switch (reason) {
    case "auth":
      return {
        symbol: "person.badge.key.fill",
        title:
          route === "builtIn"
            ? "Sign in to Tailscale with another account"
            : "Sign in to Tailscale here",
        body:
          route === "builtIn"
            ? `In Settings › Tailscale, sign out and sign in with the account ${host} uses, or turn off Only my Tailscale account can connect in Nyte › ${SHARE_LOCATION}. Then tap Try Again.`
            : `Use the same Tailscale account as ${host}, or turn off Only my Tailscale account can connect in Nyte › ${SHARE_LOCATION}. Then tap Try Again.`,
      };
    case "tailscale-sign-in":
      return {
        symbol: "person.badge.key.fill",
        title: "Sign in to Tailscale",
        body: `Use the Tailscale account ${host} uses. Nyte connects as soon as you have signed in.`,
      };
    case "tailscale-approval":
      return {
        symbol: "checkmark.shield.fill",
        title: `Approve this ${DEVICE}`,
        body: "A tailnet admin approves it in the Machines page at login.tailscale.com/admin/machines.",
      };
    case "tailscale-stopped":
      return {
        symbol: "arrow.clockwise",
        title: "Start Tailscale again",
        body: `Tap Start Tailscale. If it stops again, check this ${DEVICE}’s connection.`,
      };
    case "other-host":
      return {
        symbol: "qrcode.viewfinder",
        title: `Pair with ${host} again`,
        body: `Scan the pairing code in Nyte › ${SHARE_LOCATION} on ${host}.`,
      };
    case "update-host":
      return {
        symbol: "desktopcomputer",
        title: `Update Nyte on ${host}`,
        body: `On ${host}, open Nyte and choose Check for Updates. Then tap Try Again.`,
      };
    case "update-client":
      return {
        symbol: "iphone",
        title: `Update Nyte on this ${DEVICE}`,
        body: "Install the latest Nyte, then open it again.",
      };
    default: {
      const exhaustive: never = reason;

      return exhaustive;
    }
  }
}

export function failureCopy(failure: ShownFailure, name: string, route: TailnetRoute): ConnectCopy {
  switch (failure.kind) {
    case "refused":
      return {
        title: "Not allowed",
        body:
          route === "builtIn"
            ? `Your computer turned this ${DEVICE} away. In Settings › Tailscale, sign in with the account your computer uses, or turn off Only my Tailscale account can connect in Nyte › ${SHARE_LOCATION}.`
            : `Your computer turned this ${DEVICE} away. Sign in to Tailscale here with the same account, or turn off Only my Tailscale account can connect in Nyte › ${SHARE_LOCATION}.`,
      };
    case "silent":
      return {
        title: `Can’t reach ${name}`,
        body:
          route === "builtIn"
            ? `${failure.address} didn’t answer over your tailnet. Check your computer is awake and signed in to the same tailnet.`
            : `${failure.address} didn’t answer. Check Tailscale is on.`,
      };
    case "signIn":
      return {
        title: "Sign in to Tailscale",
        body: `Nyte reaches ${name} over your tailnet. Sign in with the Tailscale account ${name} uses.`,
      };
    case "approval":
      return {
        title: "Waiting for approval",
        body: `Your tailnet asks an admin to approve new devices. Approve this ${DEVICE} at login.tailscale.com/admin/machines, then try again.`,
      };
    case "tailnetStopped":
      return {
        title: "Tailscale stopped",
        body: failure.message === "" ? "Try again." : failure.message,
      };
    case "wrongServer":
      return {
        title: "Not a Nyte computer",
        body: `${failure.address} answered, but not as Nyte. Check the Remote Address.`,
      };
    case "mismatch":
      return {
        title: "Update Nyte",
        body: `Your computer and this ${DEVICE} run different Nyte versions. Update both.`,
      };
    case "notSaved":
      return {
        title: "Couldn’t save",
        body: `Your computer answered, but this ${DEVICE} couldn’t save it to the Keychain. Unlock your ${DEVICE} and try again.`,
      };
    case "unexpected":
      return { title: "Couldn’t connect", body: failure.detail };
    default: {
      const exhaustive: never = failure;

      return exhaustive;
    }
  }
}

export function failureLine(failure: ShownFailure, name: string, route: TailnetRoute): string {
  if (failure.kind === "silent") {
    return route === "builtIn"
      ? `Can’t reach ${name} over your tailnet. Check your computer is awake and signed in to the same tailnet.`
      : `Can’t reach ${name}. Check that Tailscale is on here and your computer is awake.`;
  }

  if (failure.kind === "signIn") return `Sign in to Tailscale to reach ${name}.`;

  const copy = failureCopy(failure, name, route);

  return `${copy.title}. ${copy.body}`;
}

/**
 * Reads a failure handed to Add Host as a route param, as the scanner does when the host it
 * scanned didn't answer. Anything else reads as no failure.
 */
export function failureFromParam(
  kind: string | undefined,
  address: string,
): ShownFailure | undefined {
  switch (kind) {
    case "refused":
    case "notSaved":
    case "signIn":
    case "approval":
      return { kind };
    case "tailnetStopped":
      return { kind, message: "" };
    case "silent":
    case "wrongServer":
    case "mismatch":
      return { kind, address };
    case "unexpected":
      return { kind, detail: "Try again." };
    default:
      return undefined;
  }
}

export function classifyConnectFailure(cause: SdkError, address: string): ConnectFailure {
  switch (cause.code) {
    case "unauthenticated":
    case "denied":
      return { kind: "refused" };
    case "unavailable":
    case "timeout":
      return { kind: "silent", address };
    case "stale":
    case "unknown":
    case "invalid":
    case "internal":
    case "not_supported":
      return { kind: "wrongServer", address };
    default: {
      const exhaustive: never = cause.code;

      return exhaustive;
    }
  }
}
