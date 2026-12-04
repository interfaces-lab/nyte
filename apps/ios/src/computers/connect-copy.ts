import type { SdkError } from "@nyte-ai/sdk";
import type { SFSymbol } from "expo-symbols";
import type { BlockedReason } from "./host-status.ts";

export type ConnectFailure =
  | { readonly kind: "refused" }
  | { readonly kind: "silent"; readonly address: string }
  | { readonly kind: "wrongServer"; readonly address: string }
  | { readonly kind: "mismatch"; readonly address: string }
  | { readonly kind: "notSaved" }
  | { readonly kind: "unexpected"; readonly detail: string }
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

export const TAILNET_HINT = "This iPhone needs Tailscale on, signed in to the same tailnet.";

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
    body: `This phone stops showing its agents and clears what it saved. They keep running on ${name}.`,
  };
}

/** The "To fix" step the Connection sheet shows for a host that won't connect until someone acts. */
export function blockedFix(reason: BlockedReason, host: string): FixCopy {
  switch (reason) {
    case "auth":
      return {
        symbol: "person.badge.key.fill",
        title: "Sign in to Tailscale here",
        body: `Use the same Tailscale account as ${host}, or turn off Only my Tailscale account can connect in Nyte › ${SHARE_LOCATION}. Then tap Try Again.`,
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
        title: "Update Nyte on this iPhone",
        body: "Install the latest Nyte, then open it again.",
      };
    default: {
      const exhaustive: never = reason;

      return exhaustive;
    }
  }
}

export function failureCopy(failure: ShownFailure, name: string): ConnectCopy {
  switch (failure.kind) {
    case "refused":
      return {
        title: "Not allowed",
        body: `Your computer turned this iPhone away. Sign in to Tailscale here with the same account, or turn off Only my Tailscale account can connect in Nyte › ${SHARE_LOCATION}.`,
      };
    case "silent":
      return {
        title: `Can’t reach ${name}`,
        body: `${failure.address} didn’t answer. Check Tailscale is on.`,
      };
    case "wrongServer":
      return {
        title: "Not a Nyte computer",
        body: `${failure.address} answered, but not as Nyte. Check the Remote Address.`,
      };
    case "mismatch":
      return {
        title: "Update Nyte",
        body: "Your computer and this iPhone run different Nyte versions. Update both.",
      };
    case "notSaved":
      return {
        title: "Couldn’t save",
        body: "Your computer answered, but this iPhone couldn’t save it to the Keychain. Unlock your iPhone and try again.",
      };
    case "unexpected":
      return { title: "Couldn’t connect", body: failure.detail };
    default: {
      const exhaustive: never = failure;

      return exhaustive;
    }
  }
}

export function failureLine(failure: ShownFailure, name: string): string {
  if (failure.kind === "silent") {
    return `Can’t reach ${name}. Check that Tailscale is on here and your computer is awake.`;
  }

  const copy = failureCopy(failure, name);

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
      return { kind };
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
