import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import { LegendList } from "@legendapp/list/react-native";
import { css, html } from "react-strict-dom";
import type { HeadName, SessionId } from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { hostUnavailableReason } from "../computers/host-status.ts";
import { useSessions } from "../computers/live.ts";
import { Button } from "../ui/button.tsx";
import { Inset, Screen } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { iconSizes, space, textStyles, useTheme } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { stopRun } from "./chat-actions.ts";
import { ChatFolder } from "./reply-links.tsx";
import { RunSheetRow } from "./run-sheet-row.tsx";
import { activityFor } from "./transcript.ts";
import type { WorkRow } from "./transcript.ts";
import { useChatRow } from "./use-chat-row.ts";
import { useChatView } from "./use-chat-view.ts";
import { DEVICE } from "../ui/device.ts";

const STEP_ESTIMATE = 48;

type RunSheetLoad =
  | { kind: "content"; row: WorkRow }
  | { kind: "loading" }
  | { kind: "unavailable"; title: string; description: string };

/** The run's full history stays available after the compact activity line disappears. */
export function RunSheetScreen({
  session,
  head,
  work,
}: {
  session: SessionId;
  head: HeadName | undefined;
  work: string;
}) {
  const host = useHost();
  const chat = useChatView(session, head);
  const folder = useChatRow(session).row?.workspace;
  const away = hostUnavailableReason(useHostStatus(chat.fresh).status, host.host.name);

  const subagents =
    useSessions(host.client, { parents: { kind: "children", session } })?.sessions ?? [];

  const load = runSheetLoad(chat.view, work, away);
  const frozen = !chat.fresh;

  const stopFooter =
    load.kind === "content" && load.row.state.kind === "live" && !frozen ? (
      <Inset>
        <html.div style={styles.footer}>
          <Button
            label="Stop agent"
            systemImage="stop.fill"
            variant="secondary"
            destructive
            busy={chat.stopping}
            onPress={() =>
              stopRun({
                client: host.client,
                session,
                head,
                away,
                newerHost: host.newerHost,
              })
            }
          />
        </html.div>
      </Inset>
    ) : undefined;

  return (
    <ChatFolder value={folder}>
      <Screen
        top={load.kind === "content" ? "under-header" : "inset"}
        centered={load.kind !== "content"}
        background="transparent"
        dock={stopFooter}
        dockMode="flow"
      >
        <Stack.Screen options={{ title: "Activity" }} />
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.Button
            icon="xmark"
            accessibilityLabel="Close"
            onPress={() => router.back()}
          />
        </Stack.Toolbar>
        {load.kind === "content" ? (
          <LegendList
            data={load.row.steps}
            ListEmptyComponent={
              <Inset start="sheet" end="sheet">
                <html.div style={styles.empty}>
                  <html.span style={textStyles.meta}>
                    {load.row.state.kind === "live" && !frozen
                      ? "No steps yet"
                      : "No steps recorded"}
                  </html.span>
                </html.div>
              </Inset>
            }
            keyExtractor={(step) => step.id}
            getItemType={(step) => step.kind}
            extraData={[subagents, frozen]}
            estimatedItemSize={STEP_ESTIMATE}
            recycleItems={false}
            contentInsetAdjustmentBehavior="automatic"
            keyboardShouldPersistTaps="handled"
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingBottom: space.turn }}
            renderItem={({ item }) => (
              <Inset start="sheet" end="sheet">
                <RunSheetRow step={item} session={session} subagents={subagents} frozen={frozen} />
              </Inset>
            )}
          />
        ) : (
          <RunSheetPlaceholder load={load} />
        )}
      </Screen>
    </ChatFolder>
  );
}

function runSheetLoad(
  view: HeadView | undefined,
  work: string,
  away: string | undefined,
): RunSheetLoad {
  if (view === undefined && away !== undefined) {
    return { kind: "unavailable", title: `Not saved on this ${DEVICE}`, description: away };
  }

  if (view === undefined) return { kind: "loading" };
  const row = activityFor(view, work);

  if (row === undefined) {
    return {
      kind: "unavailable",
      title: "Not in this chat",
      description: "This work is no longer in the chat.",
    };
  }

  return { kind: "content", row };
}

function RunSheetPlaceholder({ load }: { load: Exclude<RunSheetLoad, { kind: "content" }> }) {
  const theme = useTheme();

  return (
    <html.div style={styles.centered}>
      {load.kind === "loading" ? (
        <Loader size={iconSizes.row} color={theme.secondaryLabel} />
      ) : (
        <Unavailable title={load.title} description={load.description} />
      )}
    </html.div>
  );
}

const styles = css.create({
  empty: { display: "flex", justifyContent: "center", paddingBlock: space.turn },
  footer: { display: "flex", flexDirection: "column", paddingTop: space.slot },
  centered: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "stretch",
  },
});
