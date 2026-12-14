import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import { useConnectionState } from "@nyte-ai/sdk/react";
import type { WorkspaceGitHub } from "@nyte-ai/sdk/server";
import { useEffect, useState } from "react";
import { useRead } from "../workbench/git.ts";
import type { ProfileAccount } from "./profile-footer.tsx";

function profileAccount(github: WorkspaceGitHub | undefined): ProfileAccount | undefined {
  if (github?.gh === "ready" && github.login !== undefined) {
    return {
      kind: "signed_in",
      login: github.login,
      avatarUrl: `https://github.com/${github.login}.png?size=64`,
    };
  }

  if (github?.gh === "signed_out") return { kind: "signed_out" };
  if (github?.gh === "missing") return { kind: "cli_missing" };

  return undefined;
}

function serverName(state: ConnectionState): string | undefined {
  return state.kind === "open" ? state.server.name.split(".")[0] || undefined : undefined;
}

function useLast<T>(value: T | undefined): T | undefined {
  const [last, setLast] = useState(value);

  if (value !== undefined && value !== last) setLast(value);

  return value ?? last;
}

/**
 * Who the sidebar footer names: the server's machine, and the account its GitHub CLI is signed in
 * to. The server reads that account only with a repository's `github.status`, so it comes from
 * `folder`, one of the owner's repositories, and is kept when there is none to ask or GitHub can't
 * be reached. Both outlast a lost connection.
 */
export function useFooterIdentity(
  connection: Connection,
  folder: string | undefined,
): { readonly machineName: string | undefined; readonly account: ProfileAccount | undefined } {
  const machineName = useLast(useConnectionState(connection, serverName));
  const [returns, setReturns] = useState(0);

  const read = useRead(folder === undefined ? undefined : `${folder}\u0000${returns}`, async () =>
    connection.call("github.status", { folder: folder ?? "" }),
  ).data;

  const said = useLast(read?.gh === "failed" ? undefined : read);
  const signedIn = said?.gh === "ready";

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Signing in happens outside the app, in a terminal and the browser, so coming back to the window is when the answer can have changed.
  useEffect(() => {
    if (signedIn) return undefined;
    const readAgain = (): void => setReturns((count) => count + 1);
    window.addEventListener("focus", readAgain);

    return () => window.removeEventListener("focus", readAgain);
  }, [signedIn]);

  return { machineName, account: profileAccount(said) };
}
