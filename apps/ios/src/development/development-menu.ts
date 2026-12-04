import type { HostClient } from "@nyte-ai/sdk/client";
import { isLiveActivityActive, startLiveActivity, stopLiveActivity } from "@use-voltra/ios-client";
import { registerDevMenuItems } from "expo-dev-client";
import { router, useGlobalSearchParams } from "expo-router";
import { useEffect } from "react";
import { Alert, Appearance } from "react-native";
import { activityVariants } from "../activity/activity-content.tsx";
import { previewAttention, tellStory } from "../activity/activity-story.ts";
import type { StoryKind } from "../activity/activity-story.ts";
import { appLink } from "../activity/app-links.ts";
import { parseSessionId } from "../chat/view-helpers.ts";
import { firstParam } from "../ui/route-params.ts";

const PREVIEW_ACTIVITY = "nyte-dev-preview";

const SCREENS = [
  { name: "Open Inbox", pathname: "/" },
  { name: "Open Settings", pathname: "/settings" },
  { name: "Open conversation", pathname: "/chat/[id]" },
  { name: "Open changed files", pathname: "/changes/[id]" },
] as const;

function reportError(cause: unknown) {
  Alert.alert("Development action failed", cause instanceof Error ? cause.message : String(cause));
}

async function showActivityPreview(kind: StoryKind) {
  if (!__DEV__) return;

  const story = tellStory(previewAttention(kind), undefined, undefined);

  if (story === undefined) return;

  const variants = activityVariants({
    story,
    scheme: Appearance.getColorScheme() === "dark" ? "dark" : "light",
  });

  await startLiveActivity(variants, { activityName: PREVIEW_ACTIVITY, deepLinkUrl: appLink("") });
}

export function DevelopmentMenu({ client }: { client: HostClient | undefined }) {
  const currentId = firstParam(useGlobalSearchParams<{ id?: string | string[] }>().id);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- re-registers native dev menu items per client and conversation
  useEffect(() => {
    if (!__DEV__) return;

    const openScreen = async (pathname: (typeof SCREENS)[number]["pathname"]) => {
      if (client === undefined) throw new Error("Connect your Mac first.");

      if (pathname === "/" || pathname === "/settings") {
        router.navigate(pathname);

        return;
      }

      const selected =
        currentId === undefined
          ? (await client.sessions.list({ parents: { kind: "roots" }, limit: 1 })).items[0]?.id
          : parseSessionId(currentId);

      if (selected === undefined) throw new Error("There are no conversations on your Mac.");

      router.navigate({ pathname, params: { id: selected } });
    };

    void registerDevMenuItems([
      ...SCREENS.map(({ name, pathname }) => ({
        name,
        shouldCollapse: true,
        callback: () => {
          void openScreen(pathname).catch(reportError);
        },
      })),
      {
        name: "Live Activity: working preview",
        shouldCollapse: true,
        callback: () => {
          void showActivityPreview("working").catch(reportError);
        },
      },
      {
        name: "Live Activity: needs you preview",
        shouldCollapse: true,
        callback: () => {
          void showActivityPreview("needsYou").catch(reportError);
        },
      },
      {
        name: "Stop Live Activity preview",
        shouldCollapse: true,
        callback: () => {
          if (isLiveActivityActive(PREVIEW_ACTIVITY)) {
            void stopLiveActivity(PREVIEW_ACTIVITY, { dismissalPolicy: "immediate" }).catch(
              reportError,
            );
          }
        },
      },
    ]).catch(reportError);

    return () => {
      void registerDevMenuItems([]).catch(reportError);
    };
  }, [client, currentId]);

  return null;
}
