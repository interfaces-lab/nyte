import { createContext, use, useId } from "react";
import { AccessibilityInfo, Linking } from "react-native";
import { router } from "expo-router";
import { setStringAsync } from "expo-clipboard";
import type { LinkContextMenuItem } from "react-native-enriched-markdown";
import { SdkError } from "@nyte-ai/sdk";
import type { WorkspaceId } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
import { currentQuickLookJob } from "../changes/quick-look-job.ts";
import { quickLookHostFile, useQuickLookJob } from "../changes/quick-look.ts";
import { describeError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { useMacReach } from "../remote/open-on-mac.tsx";
import type { MacReach } from "../remote/open-on-mac.tsx";
import { haptic } from "../ui/haptics.ts";
import { toast } from "../ui/toast.tsx";
import {
  FILE_LINK,
  LOOPBACK_LINK,
  copiedFilePath,
  fileLinkPath,
  onLoopback,
  linkTarget,
  needsRoot,
  placeInFolder,
  webAddress,
} from "./link-targets.ts";
import { parseSessionId } from "./view-helpers.ts";
import { DEVICE } from "../ui/device.ts";

/** The folder a chat's file links name files in. Undefined until the chat's row says which. */
export const ChatFolder = createContext<WorkspaceId | undefined>(undefined);

/** What a Markdown block does with its links. */
export interface ReplyLinks {
  /** Follows a tapped link. */
  readonly open: (url: string) => void;
  /** The long-press menus of file and loopback links. */
  readonly menus: Record<string, LinkContextMenuItem[]>;
  /** The link whose file is downloading for Quick Look, and that file's path. */
  readonly loading: { readonly url: string; readonly path: string } | undefined;
}

/**
 * Opens an http(s) link and refuses any other. One on a loopback address belongs to the host's
 * Mac, so the Mac opens it; with no Mac to ask, a toast says why. Resolves whether the link opened.
 */
export function useOpenWebLink(): (url: string) => Promise<boolean> {
  const { client, host } = useHost();
  const reach = useMacReach("url.open");

  return (url) => {
    const target = linkTarget(url);

    if (target.kind === "loopback") {
      return openLoopback({ url, reach, client, host: host.name, hostUrl: host.url });
    }

    return target.kind === "web" ? openInBrowser(url) : Promise.resolve(false);
  };
}

/** Taps, menus and the busy link for one Markdown block in a chat. */
export function useReplyLinks(): ReplyLinks {
  const { client, host, newerHost } = useHost();
  const folder = use(ChatFolder);
  const openWeb = useOpenWebLink();
  const urlReach = useMacReach("url.open");
  const fileReach = useMacReach("file.open");
  const job = useQuickLookJob();
  const owner = `${useId()} `;
  const fileMac = fileReach.kind === "ready" ? fileReach.mac : undefined;
  const urlMac = urlReach.kind === "ready" ? urlReach.mac : undefined;

  const preview = (url: string) =>
    void previewFile({
      client,
      folder,
      path: fileLinkPath(url),
      owner: `${owner}${url}`,
      host: host.name,
      mac: fileMac?.name,
      newerHost,
    });

  const open = (url: string) => {
    const target = linkTarget(url);

    switch (target.kind) {
      case "agent": {
        const session = parseSessionId(target.session);

        if (session !== undefined) router.push(`/chat/${session}`);

        break;
      }
      case "web":
      case "loopback":
        void openWeb(target.url);

        break;
      case "file":
        preview(url);

        break;
      case "unsupported":
        break;
      default: {
        const exhaustive: never = target;

        return exhaustive;
      }
    }
  };

  const menus = {
    [FILE_LINK]: [
      { text: "Quick Look", icon: "eye", onPress: ({ url }: { url: string }) => preview(url) },
      {
        text: "Copy Path",
        icon: "doc.on.doc",
        onPress: ({ url }: { url: string }) => void setStringAsync(copiedFilePath(url)),
      },
      {
        text: `Open on ${fileMac?.name ?? "Mac"}`,
        icon: "laptopcomputer",
        visible: fileMac !== undefined,
        onPress: ({ url }: { url: string }) =>
          fileMac?.open(() => macFilePath({ client, folder, path: fileLinkPath(url) })),
      },
    ],
    [LOOPBACK_LINK]: [
      {
        text: `Open on ${urlMac?.name ?? "Mac"}`,
        icon: "laptopcomputer",
        visible: urlMac !== undefined,
        onPress: ({ url }: { url: string }) => urlMac?.open(() => ({ url })),
      },
      {
        text: "Copy Link",
        icon: "doc.on.doc",
        onPress: ({ url }: { url: string }) => void setStringAsync(url),
      },
    ],
  } satisfies Record<string, LinkContextMenuItem[]>;

  const mine =
    job?.phase === "loading" && job.owner.startsWith(owner)
      ? { url: job.owner.slice(owner.length), path: job.path }
      : undefined;

  return { open, menus, loading: mine };
}

function openInBrowser(url: string): Promise<boolean> {
  return Linking.openURL(url).then(
    () => true,
    () => {
      toast.error("Couldn't open link", url);

      return false;
    },
  );
}

function openLoopback({
  url,
  reach,
  client,
  host,
  hostUrl,
}: {
  url: string;
  reach: MacReach;
  client: HostClient;
  host: string;
  hostUrl: string;
}): Promise<boolean> {
  if (reach.kind === "ready") return reach.mac.perform(() => ({ url }));

  const sharesLoopbackWithHost = onLoopback(hostUrl);

  if (sharesLoopbackWithHost) return openInBrowser(url);

  haptic("error");
  toast.error(`Can't open ${webAddress(url)} here`, loopbackRefusal({ reach, client, host }));

  return Promise.resolve(false);
}

function loopbackRefusal({
  reach,
  client,
  host,
}: {
  reach: Exclude<MacReach, { kind: "ready" }>;
  client: HostClient;
  host: string;
}): string {
  if (client.link.snapshot().kind !== "open") {
    return `It's on ${host}, which isn't connected. Try again when it's back.`;
  }

  switch (reach.kind) {
    case "outdated":
      return `It's on ${host}. Update Nyte on ${reach.name} to open it there.`;
    case "absent":
      return `It's on ${host}, not this ${DEVICE}. Open Nyte on ${host}, then tap the link again.`;
    default: {
      const exhaustive: never = reach;

      return exhaustive;
    }
  }
}

async function previewFile({
  client,
  folder,
  path,
  owner,
  host,
  mac,
  newerHost,
}: {
  client: HostClient;
  folder: WorkspaceId | undefined;
  path: string;
  owner: string;
  host: string;
  mac: string | undefined;
  newerHost: boolean;
}): Promise<void> {
  const name = fileName(path);
  const refuse = (body: string) => {
    haptic("error");
    toast.error(`Can't preview ${name}`, body);
  };

  if (currentQuickLookJob() !== undefined) return;

  if (folder === undefined) {
    refuse("This chat\u2019s folder isn\u2019t known yet.");

    return;
  }

  try {
    const root = needsRoot(path) ? await folderRoot(client, folder) : undefined;
    const place = placeInFolder(path, root);
    const hold = mac === undefined ? "copy its path" : `open it on ${mac}`;

    if (place.kind === "outside") {
      refuse(`It\u2019s outside this chat\u2019s folder. Hold the link to ${hold}.`);

      return;
    }

    if (place.kind === "folder") {
      refuse(`It\u2019s a folder. Hold the link to ${hold}.`);

      return;
    }

    AccessibilityInfo.announceForAccessibility(`Loading ${name}`);

    await quickLookHostFile(client, folder, place.path, owner);
  } catch (cause: unknown) {
    haptic("error");
    toast.error(`Couldn't preview ${name}`, describeFileError(cause, host, newerHost));
  }
}

function describeFileError(cause: unknown, host: string, newerHost: boolean): string {
  if (cause instanceof SdkError && cause.code === "unknown") {
    return `It isn\u2019t in this chat\u2019s folder on ${host}.`;
  }

  return describeError(cause, newerHost);
}

/** Where the chat's folder sits on the host's disk, for placing an absolute path in it. */
export async function folderRoot(
  client: HostClient,
  folder: WorkspaceId,
): Promise<string | undefined> {
  const target = (await client.workspace(folder).info()).target;

  return "path" in target ? target.path : undefined;
}

async function macFilePath({
  client,
  folder,
  path,
}: {
  client: HostClient;
  folder: WorkspaceId | undefined;
  path: string;
}): Promise<{ path: string }> {
  if (needsRoot(path)) return { path };

  if (folder === undefined) throw new Error("This chat\u2019s folder isn\u2019t known yet.");
  const root = await folderRoot(client, folder);

  if (root === undefined) throw new Error("This chat\u2019s folder isn\u2019t on that Mac.");

  const place = placeInFolder(path, undefined);

  if (place.kind === "outside") throw new Error("That path is outside this chat\u2019s folder.");

  if (place.kind === "folder") throw new Error("The editor opens files, not folders.");

  return { path: `${root.replace(/\/+$/u, "")}/${place.path}` };
}

export function fileName(path: string): string {
  return path.split("/").findLast(Boolean) ?? path;
}
