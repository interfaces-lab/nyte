import { NativeTabs } from "expo-router/native-tabs";
import { INBOX_WINDOW, needsYou } from "../activity/attention.ts";
import { useHost } from "../computers/host-context.tsx";
import { useSessions } from "../computers/live.ts";

/**
 * The app's native tab bar, icons only: Home, where a new agent starts; every agent; the active
 * ones; the archived ones; and the system search tab. Active's badge counts the agents waiting on
 * the person. A chat opens over the tabs, so the bar steps aside for its composer.
 */
export function InboxTabs() {
  const client = useHost().client;
  const waiting = (useSessions(client, INBOX_WINDOW)?.sessions ?? []).filter(needsYou).length;

  return (
    <NativeTabs minimizeBehavior="onScrollDown">
      <NativeTabs.Trigger name="(home)" accessibilityLabel="New agent">
        <NativeTabs.Trigger.Icon
          sf={{ default: "square.and.pencil", selected: "square.and.pencil" }}
        />
        <NativeTabs.Trigger.Label hidden>New</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(agents)" accessibilityLabel="Agents">
        <NativeTabs.Trigger.Icon sf={{ default: "tray.full", selected: "tray.full.fill" }} />
        <NativeTabs.Trigger.Label hidden>Agents</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger
        name="(active)"
        accessibilityLabel={waiting === 0 ? "Active" : `Active, ${String(waiting)} need you`}
      >
        <NativeTabs.Trigger.Icon sf={{ default: "bolt", selected: "bolt.fill" }} />
        <NativeTabs.Trigger.Label hidden>Active</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Badge hidden={waiting === 0}>
          {String(waiting)}
        </NativeTabs.Trigger.Badge>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(archived)" accessibilityLabel="Archived">
        <NativeTabs.Trigger.Icon sf={{ default: "archivebox", selected: "archivebox.fill" }} />
        <NativeTabs.Trigger.Label hidden>Archived</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(search)" role="search" accessibilityLabel="Search">
        <NativeTabs.Trigger.Label hidden>Search</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
