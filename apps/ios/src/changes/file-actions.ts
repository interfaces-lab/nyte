import { createContext, use, useId, useSyncExternalStore } from "react";
import { AccessibilityInfo, Alert } from "react-native";
import { setStringAsync } from "expo-clipboard";
import type { SFSymbol } from "expo-symbols";
import { discardFile, pathLeaf, revertConfirmation, revertPaths } from "@nyte-ai/sdk/view";
import type { RevertTarget } from "@nyte-ai/sdk/view";
import { TailnetHttpError } from "../../modules/nyte-tailscale/src/tailnet-http.ts";
import { folderFileUrl, quickLookServerFile } from "../chat/server-files.ts";
import { describeError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { haptic } from "../ui/haptics.ts";
import { toast } from "../ui/toast.tsx";
import type { FileChange } from "./diff-lines.ts";
import { currentQuickLookJob, subscribeQuickLookJob } from "./quick-look-job.ts";

/** One item of a file row's context menu. */
export interface FileAction {
  readonly title: string;
  readonly systemImage: SFSymbol;
  readonly destructive: boolean;
  /** Whether it reads or changes the host, so it waits while the host is out of reach. */
  readonly needsHost: boolean;
  readonly run: () => void;
}

/** A file row's context menu: its items, and why those that need the host can't run now. */
export interface FileMenu {
  readonly actions: readonly FileAction[];
  readonly refusal: string | undefined;
}

export interface FileActions {
  readonly menu: (file: FileChange) => FileMenu;
  /** The file Quick Look is downloading, which shows busy. */
  readonly previewing: string | undefined;
}

/** The screen's file actions, which every file row reads. */
export const FileActionsContext = createContext<FileActions | undefined>(undefined);

export function useFileActionsContext(): FileActions {
  const actions = use(FileActionsContext);

  if (actions === undefined) throw new Error("A file row needs the screen’s file actions.");

  return actions;
}

/**
 * Quick Look, Copy Path and, for a file the working tree changed, Discard Changes, for the files of
 * the repository at `root` that the chat's `folder` sits in. Quick Look and Discard need the host,
 * so they refuse while it is out of reach.
 */
export function useFileActions({
  folder,
  root,
  away,
}: {
  folder: string | undefined;
  /** The repository's root, which the listed paths start from. */
  root: string | undefined;
  away: string | undefined;
}): FileActions {
  const { connection, host } = useHost();
  const owner = useId();
  const job = useSyncExternalStore(subscribeQuickLookJob, currentQuickLookJob);
  const base = root ?? folder;
  const refusal =
    away ?? (base === undefined ? "This chat\u2019s folder isn\u2019t known yet." : undefined);

  const preview = (place: string, path: string) => {
    const name = pathLeaf(path);

    AccessibilityInfo.announceForAccessibility(`Loading ${name}`);
    void quickLookServerFile({ url: folderFileUrl(host, place, path), name, path, owner }).catch(
      (cause: unknown) => {
        haptic("error");
        toast.error(`Couldn\u2019t preview ${name}`, describeFileError(cause, host.name));
      },
    );
  };

  const discard = (target: RevertTarget) => {
    const words = revertConfirmation(target);

    Alert.alert(words.title, words.description, [
      { text: "Cancel", style: "cancel" },
      {
        text: words.confirmLabel,
        style: "destructive",
        onPress: () =>
          void discardFile(connection, folder, revertPaths(target), target.staged).then(
            (outcome) => {
              if (outcome.kind === "done") {
                haptic("success");

                return;
              }

              haptic("error");
              toast.error(`Couldn\u2019t discard ${pathLeaf(target.path)}`, outcome.reason);
            },
          ),
      },
    ]);
  };

  const menu = (file: FileChange): FileMenu => {
    const actions: FileAction[] = [];

    if (base !== undefined && file.status !== "deleted") {
      actions.push({
        title: "Quick Look",
        systemImage: "eye",
        destructive: false,
        needsHost: true,
        run: () => preview(base, file.path),
      });
    }

    if (base !== undefined) {
      actions.push({
        title: "Copy Path",
        systemImage: "doc.on.doc",
        destructive: false,
        needsHost: false,
        run: () => void setStringAsync(`${base.replace(/\/+$/u, "")}/${file.path}`),
      });
    }

    const { revert } = file;

    if (revert !== undefined) {
      const words = revertConfirmation(revert);

      actions.push({
        title: words.title === "Delete File" ? "Delete File" : "Discard Changes",
        systemImage: words.title === "Delete File" ? "trash" : "arrow.uturn.backward",
        destructive: true,
        needsHost: true,
        run: () => discard(revert),
      });
    }

    return { actions, refusal };
  };

  return {
    menu,
    previewing: job?.owner === owner && job.phase === "loading" ? job.path : undefined,
  };
}

function describeFileError(cause: unknown, host: string): string {
  if (cause instanceof TailnetHttpError && cause.status === 404) {
    return `It isn\u2019t on ${host} anymore.`;
  }

  return describeError(cause);
}
