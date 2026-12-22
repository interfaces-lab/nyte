import { createContext, use, useId, useSyncExternalStore } from "react";
import { AccessibilityInfo, Linking } from "react-native";
import { router } from "expo-router";
import { setStringAsync } from "expo-clipboard";
import type { LinkContextMenuItem } from "react-native-enriched-markdown";
import { TailnetHttpError } from "../../modules/nyte-tailscale/src/tailnet-http.ts";
import { currentQuickLookJob, subscribeQuickLookJob } from "../changes/quick-look-job.ts";
import { describeError } from "../computers/connection.ts";
import type { SavedHost } from "../computers/connection.ts";
import { openForwardedPage } from "../computers/forwarded-page.ts";
import { useHost } from "../computers/host-context.tsx";
import { haptic } from "../ui/haptics.ts";
import { toast } from "../ui/toast.tsx";
import {
  FILE_LINK,
  LOOPBACK_LINK,
  copiedFilePath,
  fileLinkPath,
  fileName,
  linkTarget,
  onLoopback,
  placeInFolder,
} from "./link-targets.ts";
import { folderFileUrl, quickLookServerFile } from "./server-files.ts";

export const ChatFolder = createContext<string | undefined>(undefined);

export interface ReplyLinks {
  readonly open: (url: string) => void;
  readonly menus: Record<string, LinkContextMenuItem[]>;
  readonly loading: { readonly url: string; readonly path: string } | undefined;
}

const CHAT_ID = /^[\w-]+$/u;

export function useOpenWebLink(): (url: string) => Promise<boolean> {
  const { host, connection } = useHost();

  return (url) => {
    const target = linkTarget(url);

    if (target.kind === "loopback") {
      return onLoopback(host.address)
        ? openInBrowser(url)
        : openForwardedPage(url, host.address, connection);
    }

    return target.kind === "web" ? openInBrowser(url) : Promise.resolve(false);
  };
}

export function useReplyLinks(): ReplyLinks {
  const { host } = useHost();
  const folder = use(ChatFolder);
  const openWeb = useOpenWebLink();
  const job = useSyncExternalStore(subscribeQuickLookJob, currentQuickLookJob);
  const owner = `${useId()} `;

  const preview = (url: string) =>
    void previewFile({ host, folder, path: fileLinkPath(url), owner: `${owner}${url}` });

  const open = (url: string) => {
    const target = linkTarget(url);

    switch (target.kind) {
      case "agent":
        if (CHAT_ID.test(target.session)) router.push(`/chat/${target.session}`);

        break;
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
    ],
    [LOOPBACK_LINK]: [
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

async function previewFile({
  host,
  folder,
  path,
  owner,
}: {
  host: SavedHost;
  folder: string | undefined;
  path: string;
  owner: string;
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

  const place = placeInFolder(path, folder);

  if (place.kind === "outside") {
    refuse("It\u2019s outside this chat\u2019s folder. Hold the link to copy its path.");

    return;
  }

  if (place.kind === "folder") {
    refuse("It\u2019s a folder. Hold the link to copy its path.");

    return;
  }

  AccessibilityInfo.announceForAccessibility(`Loading ${name}`);

  try {
    await quickLookServerFile({
      url: folderFileUrl(host, folder, place.path),
      name,
      path: place.path,
      owner,
    });
  } catch (cause: unknown) {
    haptic("error");
    toast.error(`Couldn't preview ${name}`, describeFileError(cause, host.name));
  }
}

function describeFileError(cause: unknown, host: string): string {
  if (cause instanceof TailnetHttpError && cause.status === 404) {
    return `It isn\u2019t in this chat\u2019s folder on ${host}.`;
  }

  return describeError(cause);
}
