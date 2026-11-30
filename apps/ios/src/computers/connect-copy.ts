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

export function failureCopy(failure: ConnectFailure, name: string): ConnectCopy {
  switch (failure.kind) {
    case "refused":
      return {
        title: "Not Allowed",
        body: `Your computer turned this iPhone away. Sign in to Tailscale here with the same account, or turn off Only my Tailscale account can connect in Nyte › ${SHARE_LOCATION}.`,
      };
    case "silent":
      return {
        title: `Can’t Reach ${name}`,
        body: `Nothing answered at ${failure.address}. Check that Tailscale is on here and that your computer is awake.`,
      };
    case "wrongServer":
      return {
        title: "Not a Nyte Computer",
        body: `${failure.address} answered, but not as Nyte. Check the Remote Address.`,
      };
    case "mismatch":
      return {
        title: "Update Nyte",
        body: "Your computer and this iPhone run different Nyte versions. Update both.",
      };
    case "notSaved":
      return {
        title: "Couldn’t Save",
        body: "Your computer answered, but this iPhone couldn’t save it to the Keychain. Unlock your iPhone and try again.",
      };
    case "unexpected":
      return { title: "Couldn’t Connect", body: failure.detail };
    case "cancelled":
      return { title: "Stopped", body: "You stopped connecting." };
    default: {
      const exhaustive: never = failure;

      return exhaustive;
    }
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
