import type { SFSymbol } from "expo-symbols";
import type { BlockedReason } from "./host-status.ts";
import type { PairResult } from "./pairing.ts";
import type { TailnetRoute } from "./tailnet-gate.ts";
import type { TailnetStatus } from "../../modules/nyte-tailscale/src/nyte-tailscale.ts";
import { DEVICE } from "../ui/device.ts";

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
  title: "Pair with Your Mac",
  body: `On your Mac, open Nyte › ${SHARE_LOCATION} and choose Pair Device. Then scan the code it shows.`,
};

export const PASTE_HINT = `Copy the link under the code in Nyte › ${SHARE_LOCATION} on your Mac, then paste it here.`;

export const CONFIRM_ON_MAC = "Confirm this code on your Mac";

/** What the pairing form says about reaching the Mac, on each route. */
export function tailnetHint(route: TailnetRoute): string {
  return route === "builtIn"
    ? `Nyte signs this ${DEVICE} in to Tailscale itself. Use the account your Mac uses.`
    : `This ${DEVICE} needs the Tailscale app on, signed in to the same tailnet.`;
}

/** The route choices, as the pairing form and Settings word them. */
export const ROUTE_CHOICES = [
  { value: "builtIn", label: "Built-in Tailscale" },
  { value: "app", label: "Tailscale App" },
] as const satisfies readonly { readonly value: TailnetRoute; readonly label: string }[];

export function routeFooter(route: TailnetRoute): string {
  return route === "builtIn"
    ? `Nyte connects this ${DEVICE} directly to your tailnet. No separate VPN app is needed.`
    : `Turn on the Tailscale app on this ${DEVICE} and use the same tailnet as your Mac.`;
}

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
  body: `Nyte can’t reach your Mac until you sign in again, and this ${DEVICE} has to pair again. Your Mac keeps running.`,
};

export const SCAN_HINT = "Point at the pairing code on your Mac";

export const INVALID_CODE = "That’s not a Nyte pairing code";

export const CAMERA_OFF: ConnectCopy = {
  title: "Camera access is off",
  body: "Allow the camera to scan, or paste the pairing link.",
};

export const NO_CAMERA: ConnectCopy = {
  title: "No camera on this device",
  body: "Paste the pairing link from your Mac instead.",
};

export const PROJECTS_FOOTER = "Tap an available folder to start a new agent there.";

export function forgetConfirm(name: string): ConnectCopy {
  return {
    title: `Forget ${name}?`,
    body: `This ${DEVICE} stops showing its agents and clears what it saved. They keep running on ${name}. To remove this ${DEVICE} from ${name}, use ${SHARE_LOCATION} there.`,
  };
}

/** What a pairing that didn't end paired says, or undefined for one the person cancelled. */
export function pairFailure(outcome: PairResult, name: string): ConnectCopy | undefined {
  switch (outcome.kind) {
    case "paired":
    case "cancelled":
      return undefined;
    case "rejected":
      return { title: "Not allowed", body: `${name} turned this ${DEVICE} away.` };
    case "closed":
      return {
        title: "Pairing closed",
        body: `The code on ${name} expired, or another device paired first. Show a new code on ${name} and scan it.`,
      };
    case "denied":
      return { title: "Link no longer works", body: outcome.message };
    case "unreachable":
      return {
        title: `Can’t reach ${name}`,
        body: `${outcome.message} Check that ${name} is awake with Remote Access on, and that this ${DEVICE} is on the same tailnet.`,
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
      return { title: "Tailscale stopped", body: outcome.message || "Try again." };
    case "notSaved":
      return {
        title: "Couldn’t save",
        body: `${name} paired with this ${DEVICE}, but the Keychain didn’t save it. Unlock your ${DEVICE} and pair again.`,
      };
    default: {
      const exhaustive: never = outcome;

      return exhaustive;
    }
  }
}

/** The "To fix" step the Connection sheet shows for a host that won't connect until someone acts. */
export function blockedFix(reason: BlockedReason, host: string): FixCopy {
  switch (reason) {
    case "unpaired":
    case "other-server":
      return {
        symbol: "qrcode.viewfinder",
        title: `Pair with ${host} again`,
        body: `Scan the pairing code in Nyte › ${SHARE_LOCATION} on ${host}.`,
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
    default: {
      const exhaustive: never = reason;

      return exhaustive;
    }
  }
}
