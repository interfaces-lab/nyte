import type { Connection } from "@nyte-ai/sdk/connect";
import { registerDevMenuItems } from "expo-dev-client";
import { router, useGlobalSearchParams } from "expo-router";
import { useEffect } from "react";
import { Alert } from "react-native";
import { startActivityPreview, stopActivityPreview } from "../activity/activity-sync.ts";
import { firstParam } from "../ui/route-params.ts";

const SCREENS = [
  { name: "Open Inbox", pathname: "/" },
  { name: "Open Settings", pathname: "/settings" },
  { name: "Open conversation", pathname: "/chat/[id]" },
  { name: "Open changed files", pathname: "/changes/[id]" },
] as const;

function reportError(cause: unknown) {
  Alert.alert("Development action failed", cause instanceof Error ? cause.message : String(cause));
}

export function DevelopmentMenu({ connection }: { connection: Connection | undefined }) {
  const currentId = firstParam(useGlobalSearchParams<{ id?: string | string[] }>().id);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- re-registers native dev menu items per connection and conversation
  useEffect(() => {
    if (!__DEV__) return;

    const openScreen = async (pathname: (typeof SCREENS)[number]["pathname"]) => {
      if (connection === undefined) throw new Error("Pair with your Mac first.");

      if (pathname === "/" || pathname === "/settings") {
        router.navigate(pathname);

        return;
      }

      const selected = currentId ?? (await connection.call("chats.list", {})).chats[0]?.id;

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
        callback: () => startActivityPreview("working"),
      },
      {
        name: "Live Activity: needs you preview",
        shouldCollapse: true,
        callback: () => startActivityPreview("needsYou"),
      },
      {
        name: "Stop Live Activity preview",
        shouldCollapse: true,
        callback: stopActivityPreview,
      },
    ]).catch(reportError);

    return () => {
      void registerDevMenuItems([]).catch(reportError);
    };
  }, [connection, currentId]);

  return null;
}
