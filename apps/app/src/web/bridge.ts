import type { Connection as SdkConnection } from "@nyte-ai/sdk";
import type {
  NyteBridge,
  OpenWorkspaceOutcome,
  RegisterWorkspaceOutcome,
} from "../contract/bridge.ts";
import { registerFolder } from "../contract/register-folder.ts";
import { connectHost } from "../data/connection.ts";
import type { HostEndpoint } from "../contract/connection.ts";
import { requestFolderPath } from "./add-folder.tsx";

export interface WebBridge {
  readonly bridge: NyteBridge;
  connect(address: string): Promise<Pick<SdkConnection, "hostId">>;
}

const NOT_CONNECTED = "The app is not connected to a server.";

const SERVER = "Change servers from the connect screen.";

const refuse = (message: string) => (): Promise<never> => Promise.reject(new Error(message));

const WEB_VERSION = "web";

function browserPlatform(): NodeJS.Platform {
  const name = `${navigator.platform} ${navigator.userAgent}`;

  if (/Mac|iPhone|iPad/i.test(name)) return "darwin";

  if (/Win/i.test(name)) return "win32";

  return "linux";
}

function keepUnsavedEdits(event: BeforeUnloadEvent): void {
  event.preventDefault();
}

function webPageUrl(url: string): string | undefined {
  try {
    const parsed = new URL(url);

    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

export function createWebBridge(): WebBridge {
  let endpoint: HostEndpoint | undefined;
  let connection: SdkConnection | undefined;

  const connected = (): SdkConnection => {
    if (connection === undefined) throw new Error(NOT_CONNECTED);

    return connection;
  };

  const registerWorkspace = ({ path }: { path: string }): Promise<RegisterWorkspaceOutcome> =>
    registerFolder(async () => connected(), path, false, "server");

  const openWorkspace = async (input: { path: string }): Promise<OpenWorkspaceOutcome> => {
    const registered = await registerWorkspace(input);

    return registered.kind === "failed"
      ? registered
      : { kind: "opened", workspace: registered.workspace, needsTrust: registered.needsTrust };
  };

  const bridge: NyteBridge = {
    clientSurface: "web",
    platform: browserPlatform(),
    machineName: undefined,
    host: {
      onMenuCommand: () => () => undefined,
      setThemePreference: () => undefined,
      endpoint: async () => {
        if (endpoint === undefined) throw new Error(NOT_CONNECTED);

        return endpoint;
      },
      fonts: () => Promise.resolve({ sans: [], monospace: [] }),
      openWorkspace,
      registerWorkspace,
      pickWorkspace: async (): Promise<OpenWorkspaceOutcome> => {
        const path = await requestFolderPath(connected().hostId);

        return path === undefined ? { kind: "cancelled" } : openWorkspace({ path });
      },
      pickFolder: () => requestFolderPath(connected().hostId),
      server: {
        state: () => Promise.resolve({ kind: "none" }),
        connect: refuse(SERVER),
        disconnect: refuse(SERVER),
      },
      openExternal: async ({ url }) => {
        const page = webPageUrl(url);

        if (page === undefined) throw new Error("Only web pages open from the web app.");
        window.open(page, "_blank", "noopener");
      },
      confirmExternal: async ({ url }) =>
        window.confirm(`Open external website?\n\n${url}`) ? "open" : "cancel",
      pathForFile: () => "",
      setUnsavedEdits: (held) => {
        if (held) window.addEventListener("beforeunload", keepUnsavedEdits);
        else window.removeEventListener("beforeunload", keepUnsavedEdits);
      },
      onEvent: () => () => undefined,
    },
  };

  return {
    bridge,
    connect: async (address) => {
      const chosen: HostEndpoint = { url: address, version: WEB_VERSION };
      const opened = await connectHost(chosen);

      await connection?.close();
      connection = opened;
      endpoint = chosen;

      return opened;
    },
  };
}
