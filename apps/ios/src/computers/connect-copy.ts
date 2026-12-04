import type { SdkError } from "@nyte-ai/sdk";

export type ConnectFailure =
  | { readonly kind: "refused" }
  | { readonly kind: "silent"; readonly address: string }
  | { readonly kind: "wrongServer"; readonly address: string }
  | { readonly kind: "mismatch"; readonly address: string }
  | { readonly kind: "notSaved" }
  | { readonly kind: "unexpected"; readonly detail: string }
  | { readonly kind: "cancelled" };

export type ConnectStage =
  | { readonly kind: "idle" }
  | { readonly kind: "verifying"; readonly address: string }
  | { readonly kind: "rejected"; readonly reason: string }
  | ConnectFailure;

export interface ConnectCopy {
  readonly title: string;
  readonly body: string;
}

export const SHARE_LOCATION = "Settings › Remote Access";

export const PAIR_COPY: ConnectCopy = {
  title: "Pair with Your Computer",
  body: `On your computer, open Nyte › ${SHARE_LOCATION} and choose Pair Device. Then scan the code it shows.`,
};

export const OFFLINE_COPY: ConnectCopy = {
  title: "No internet connection",
  body: "Nyte reconnects when this iPhone is back online.",
};

export const ADD_HOST_HINT = `Enter the Remote Address from Nyte › ${SHARE_LOCATION} on your computer.`;

export const TAILNET_HINT = "This iPhone needs Tailscale on, signed in to the same tailnet.";

export const SCAN_HINT = "Point at the pairing code on your computer";

export const CAMERA_OFF: ConnectCopy = {
  title: "Camera access is off",
  body: "Turn it on to scan, or type the address.",
};

export const CAMERA_ASK: ConnectCopy = {
  title: "Camera access needed",
  body: "Allow camera access to scan the code on your computer.",
};

export const NO_CAMERA: ConnectCopy = {
  title: "No camera on this device",
  body: "Use Connect Manually and enter its Remote Address instead.",
};

export function forgetFooter(name: string): string {
  return `Removes this host from the phone. Agents keep running on ${name}.`;
}

export function forgetConfirm(name: string): ConnectCopy {
  return {
    title: `Forget ${name}?`,
    body: `This phone stops showing its agents. They keep running on ${name}.`,
  };
}

export function failureCopy(failure: ConnectFailure, name: string): ConnectCopy {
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
    case "cancelled":
      return { title: "Stopped", body: "You stopped connecting." };
    default: {
      const exhaustive: never = failure;

      return exhaustive;
    }
  }
}

export function failureLine(failure: ConnectFailure, name: string): string {
  if (failure.kind === "silent") {
    return `Can’t reach ${name}. Check that Tailscale is on here and your computer is awake.`;
  }

  const copy = failureCopy(failure, name);

  return `${copy.title}. ${copy.body}`;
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
