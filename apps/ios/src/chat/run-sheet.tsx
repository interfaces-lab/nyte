import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import { LegendList } from "@legendapp/list/react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import type { HeadName, SessionId } from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";
import { useOpenQuestion } from "../answers/open-question.ts";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { hostUnavailableReason } from "../computers/host-status.ts";
import { useSessions } from "../computers/live.ts";
import { Button } from "../ui/button.tsx";
import { Inset } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { iconSizes, space, useTheme } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { stopRun } from "./chat-actions.ts";
import { ChatFolder } from "./reply-links.tsx";
import { RunSheetRow } from "./run-sheet-row.tsx";
import { transcriptRows } from "./transcript.ts";
import type { TranscriptRow, WorkRow } from "./transcript.ts";
import { useChatRow } from "./use-chat-row.ts";
import { useChatView } from "./use-chat-view.ts";
import { workTitle, workWords } from "./work-words.ts";
import { DEVICE } from "../ui/device.ts";

const STEP_ESTIMATE = 48;

type RunSheetLoad =
  | { kind: "content"; row: WorkRow }
  | { kind: "loading" }
  | { kind: "unavailable"; title: string; description: string };

/**
 * One stretch of a chat's work, opened from its work line: a form sheet titled with that line,
 * listing the thoughts and tool calls in it. A live stretch can stop the agent from here.
 */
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

  const asking = useOpenQuestion(session, chat.view, subagents) !== undefined;
  const load = runSheetLoad(chat.view, work, away);
  const frozen = !chat.fresh;

  const title =
    load.kind === "content"
      ? workTitle(
          workWords(load.row, {
            asking,
            frozen,
            agentTitle: (child) =>
              subagents.find((candidate) => candidate.id === child)?.name ?? undefined,
          }),
        )
      : "Work";

  return (
    <ChatFolder value={folder}>
      <SafeAreaView edges={["bottom"]} style={{ flex: 1 }}>
        <Stack.Screen options={{ title }} />
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.Button
            icon="xmark"
            accessibilityLabel="Close"
            onPress={() => router.back()}
          />
        </Stack.Toolbar>
        {load.kind === "content" ? (
          <>
            <LegendList
              data={load.row.steps}
              keyExtractor={(step) => step.id}
              getItemType={(step) => step.kind}
              extraData={[subagents, frozen]}
              estimatedItemSize={STEP_ESTIMATE}
              recycleItems={false}
              contentInsetAdjustmentBehavior="automatic"
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingBottom: space.turn }}
              renderItem={({ item }) => (
                <Inset start="sheet" end="sheet">
                  <RunSheetRow
                    step={item}
                    session={session}
                    subagents={subagents}
                    frozen={frozen}
                  />
                </Inset>
              )}
            />
            {load.row.state.kind === "live" && !frozen ? (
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
            ) : null}
          </>
        ) : (
          <RunSheetPlaceholder load={load} />
        )}
      </SafeAreaView>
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
  const row = transcriptRows(view).find(
    (candidate: TranscriptRow): candidate is WorkRow =>
      candidate.kind === "work" && candidate.id === work,
  );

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
  footer: { display: "flex", flexDirection: "column", paddingTop: space.slot },
  centered: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "stretch",
  },
});
