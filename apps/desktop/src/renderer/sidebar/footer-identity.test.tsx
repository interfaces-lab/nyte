// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import type { WorkspaceGitHub } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import { useFooterIdentity } from "./footer-identity.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

type Identity = ReturnType<typeof useFooterIdentity>;

const OPEN: ConnectionState = {
  kind: "open",
  server: { id: "server", name: "Studio.local", version: "1", build: "1", schema: "s" },
  sameSchema: true,
};

const OCTOCAT: Identity = {
  machineName: "Studio",
  account: {
    kind: "signed_in",
    login: "octocat",
    avatarUrl: "https://github.com/octocat.png?size=64",
  },
};

const mounted: (() => void)[] = [];

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
});

function mount(statuses: Record<string, WorkspaceGitHub>): {
  readonly identity: () => Identity | undefined;
  readonly reads: readonly string[];
  readonly show: (folder: string | undefined) => Promise<void>;
  readonly connect: (state: ConnectionState) => void;
  readonly focusWindow: () => Promise<void>;
} {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  let state = OPEN;
  let seen: Identity | undefined;
  const listeners = new Set<() => void>();
  const reads: string[] = [];

  const stub = {
    state: {
      get: () => state,
      subscribe: (listener: () => void) => {
        listeners.add(listener);

        return () => listeners.delete(listener);
      },
    },
    call: (_method: "github.status", { folder }: { readonly folder: string }) => {
      reads.push(folder);
      const status = statuses[folder];

      return status === undefined
        ? Promise.reject(new Error(`${folder} is in no git repository with a work tree`))
        : Promise.resolve(status);
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the state and the one call the footer makes.
  const connection = stub as unknown as Connection;

  function Probe({ folder }: { readonly folder: string | undefined }): null {
    seen = useFooterIdentity(connection, folder);

    return null;
  }

  const host = document.body.appendChild(document.createElement("div"));
  const root: Root = createRoot(host);
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });

  const settle = async (): Promise<void> => {
    await act(async () => {
      for (let index = 0; index < 10; index += 1) await Promise.resolve();
    });
  };

  return {
    identity: () => seen,
    reads,
    show: async (folder) => {
      act(() => root.render(<Probe folder={folder} />));
      await settle();
    },
    connect: (next) =>
      act(() => {
        state = next;
        for (const listener of listeners) listener();
      }),
    focusWindow: async () => {
      act(() => {
        window.dispatchEvent(new Event("focus"));
      });
      await settle();
    },
  };
}

test("names the server's machine without its domain, and the account github.status reports", async () => {
  const footer = mount({ "/code/nyte": { gh: "ready", login: "octocat" } });

  await footer.show(undefined);
  expect(footer.identity()).toEqual({ machineName: "Studio", account: undefined });

  await footer.show("/code/nyte");
  expect(footer.identity()).toEqual(OCTOCAT);
});

test("keeps the account through a folder with no repository, a failed read and a lost connection", async () => {
  const footer = mount({
    "/code/nyte": { gh: "ready", login: "octocat" },
    "/code/offline": { gh: "failed", problem: "Couldn't reach GitHub. Try again." },
  });

  await footer.show("/code/nyte");
  await footer.show("/notes");
  expect(footer.identity()).toEqual(OCTOCAT);

  await footer.show("/code/offline");
  expect(footer.identity()).toEqual(OCTOCAT);

  await footer.show(undefined);
  footer.connect({ kind: "away", reason: "socket closed", since: 0, unstable: false });
  expect(footer.identity()).toEqual(OCTOCAT);
});

test("signed out, coming back to the window reads again until an account is signed in", async () => {
  const statuses: Record<string, WorkspaceGitHub> = { "/code/nyte": { gh: "signed_out" } };
  const footer = mount(statuses);

  await footer.show("/code/nyte");
  expect(footer.identity()?.account).toEqual({ kind: "signed_out" });
  expect(footer.reads).toHaveLength(1);

  statuses["/code/nyte"] = { gh: "ready", login: "octocat" };
  await footer.focusWindow();
  expect(footer.identity()).toEqual(OCTOCAT);
  expect(footer.reads).toHaveLength(2);

  await footer.focusWindow();
  expect(footer.reads).toHaveLength(2);
});
