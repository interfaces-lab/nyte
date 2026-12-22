import type { ShellServerUpdate, ShellServerWait } from "../../shared/bridge-contract.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useShellValue } from "../settings/shell-value.ts";

type Named = Extract<ShellServerWait, { readonly kind: "file" | "chats" | "terminal" }>;

const ORDER: readonly Named["kind"][] = ["file", "chats", "terminal"];

function describeWait(wait: Named, providerName: (provider: string) => string): string {
  switch (wait.kind) {
    case "file":
      return `unsaved changes in ${wait.name === "" ? "the Editor" : wait.name}`;
    case "chats": {
      const name = wait.provider === undefined ? "" : `${providerName(wait.provider)} `;

      return `${String(wait.count)} ${name}${wait.count === 1 ? "chat" : "chats"}`;
    }
    case "terminal":
      return wait.name === "" ? "a terminal" : `the ${wait.name} terminal`;
    default: {
      const exhaustive: never = wait;

      return exhaustive;
    }
  }
}

/**
 * Writes what the server's restart waits for, in one line: "Waiting for 1 Claude Code chat and 2
 * more". Unsaved files come first, then chats, then terminals. `providerName` turns a provider ID
 * into the name shown.
 */
export function waitSentence(
  on: readonly ShellServerWait[],
  providerName: (provider: string) => string,
): string {
  const named = ORDER.flatMap((kind) => on.filter((wait): wait is Named => wait.kind === kind));
  const [first, ...rest] = named;

  if (first === undefined) {
    return waitsOnlyInFront(on) ? "Finishes when you leave Nyte" : "Restart to finish it";
  }
  const more = rest.reduce((sum, wait) => sum + (wait.kind === "chats" ? wait.count : 1), 0);

  return `Waiting for ${describeWait(first, providerName)}${more === 0 ? "" : ` and ${String(more)} more`}`;
}

/** Whether the restart loses nothing, and waits only for the person to leave Nyte. */
export function waitsOnlyInFront(on: readonly ShellServerWait[]): boolean {
  return on.length > 0 && on.every((wait) => wait.kind === "in_front");
}

/**
 * Follows whether the server still has to restart to finish an update. It is `undefined` until the
 * main process answers, and stays so in a browser and in an app that doesn't finish updates by
 * itself.
 */
export function useServerUpdate(): ShellServerUpdate | undefined {
  const bridge = getShellBridge();

  return useShellValue<ShellServerUpdate | undefined>(
    async () => bridge.getServerUpdate?.(),
    (listener) => bridge.onServerUpdateChange?.(listener) ?? (() => undefined),
  );
}
