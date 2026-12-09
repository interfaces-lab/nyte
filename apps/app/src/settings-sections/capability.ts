import { clientCapabilities } from "../contract/client-actions.ts";
import { nyte } from "../contract/nyte.ts";

export type Capability = "desktop" | "mac" | "browser" | "providers" | "account";

export function available(needs: readonly Capability[]): boolean {
  if (needs.length === 0) return true;
  const desktop = nyte.clientSurface === "desktop";

  const context: Record<Capability, boolean> = {
    desktop,
    mac: nyte.platform === "darwin",
    browser: clientCapabilities(nyte.host).browser,
    providers: desktop,
    account: desktop,
  };

  return needs.every((need) => context[need]);
}
