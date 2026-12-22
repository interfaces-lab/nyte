import { toast } from "../ui/toast.tsx";
import type { HostStatus } from "./host-status.ts";
import { tailnet } from "./tailnet.ts";

export function tailnetSignInLabel(status: HostStatus): string | undefined {
  if (status.kind !== "blocked") return undefined;

  switch (status.reason) {
    case "tailscale-sign-in":
      return "Sign In to Tailscale";
    case "tailscale-stopped":
      return "Start Tailscale";
    default:
      return undefined;
  }
}

export async function signInToTailnet(retry: () => void): Promise<void> {
  const result = await tailnet.signIn();

  if (result.kind === "failed") {
    toast.error("Couldn’t sign in to Tailscale", result.message);

    return;
  }

  if (result.kind === "signedIn") retry();
}
