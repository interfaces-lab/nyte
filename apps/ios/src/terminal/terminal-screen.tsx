import { useState, useSyncExternalStore } from "react";
import { describeError } from "../computers/connection.ts";
import { toast } from "../ui/toast.tsx";
import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { StyleSheet, View } from "react-native";
import { css, html } from "react-strict-dom";
import { Terminal } from "../../modules/nyte-terminal/src/terminal.tsx";
import { TerminalConnection } from "../../modules/nyte-terminal/src/terminal-connection.ts";
import type { TerminalStatus } from "../../modules/nyte-terminal/src/terminal-connection.ts";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { TerminalsTerminal } from "@nyte-ai/sdk/server";
import { replyAge } from "@nyte-ai/sdk/view";
import { DEVICE } from "../ui/device.ts";
import { Button } from "../ui/button.tsx";
import { Inset, Screen } from "../ui/layout.tsx";
import { radii, space, tileTints } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { useTerminalActions, useTerminals } from "./terminal-actions.ts";
import type { TerminalActions } from "./terminal-actions.ts";
import { startedByAgent, terminalTitle } from "./terminal-list.ts";
import { laneOpener, terminalClient } from "./terminal-transport.ts";
import { Text } from "@nyte-ai/ui/text";

const OUTPUT_LINES = 200;

export function TerminalScreen({
  id,
  connection,
  address,
  take,
}: {
  id: string;
  connection: Connection;
  address: string;
  take: boolean;
}) {
  const [terminal] = useState(
    () =>
      new TerminalConnection({
        terminal: id,
        server: connection,
        open: laneOpener(address),
        client: terminalClient(),
        name: DEVICE,
        claim: take,
      }),
  );
  const status = useSyncExternalStore(terminal.subscribe, terminal.snapshot);
  const feed = useTerminals();
  const actions = useTerminalActions();
  const record =
    feed.status === "ready"
      ? feed.data.terminals.find((candidate) => candidate.id === id)
      : undefined;

  if (feed.status === "ready" && record === undefined) {
    return (
      <>
        <Stack.Screen options={{ title: "Terminal" }} />
        <Screen centered readingColumn background="grouped">
          <Unavailable
            title="Terminal closed"
            description="This terminal is no longer on the server."
            systemImage="apple.terminal"
          />
        </Screen>
      </>
    );
  }

  const job = record !== undefined && startedByAgent(record);

  return (
    <Screen background="grouped">
      <Stack.Screen
        options={{ title: record === undefined ? "Terminal" : terminalTitle(record) }}
      />
      {record === undefined ? null : <TerminalMenu record={record} actions={actions} />}
      <Inset>
        <TerminalHeader
          status={status}
          record={record}
          terminal={terminal}
          connection={connection}
          onStop={job && record !== undefined ? () => actions.stop(record) : undefined}
        />
      </Inset>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <Inset grow>
          <View style={frame.card}>
            <Terminal
              terminal={terminal}
              readOnly={record === undefined || job}
              style={{ flex: 1 }}
            />
          </View>
        </Inset>
      </KeyboardAvoidingView>
    </Screen>
  );
}

function TerminalMenu({
  record,
  actions,
}: {
  record: TerminalsTerminal;
  actions: TerminalActions;
}) {
  const job = startedByAgent(record);
  const running = record.exit === undefined;

  if (job && !running) return null;

  return (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Terminal options">
        {running ? (
          <Stack.Toolbar.MenuAction icon="stop.circle" onPress={() => actions.stop(record)}>
            Stop
          </Stack.Toolbar.MenuAction>
        ) : null}
        {job ? null : (
          <Stack.Toolbar.MenuAction
            icon="xmark.circle"
            destructive
            onPress={() => actions.close(record, leave)}
          >
            Close Terminal
          </Stack.Toolbar.MenuAction>
        )}
      </Stack.Toolbar.Menu>
    </Stack.Toolbar>
  );
}

function leave(): void {
  if (router.canGoBack()) router.back();
  else router.replace("/");
}

function TerminalHeader({
  status,
  record,
  terminal,
  connection,
  onStop,
}: {
  status: TerminalStatus;
  record: TerminalsTerminal | undefined;
  terminal: TerminalConnection;
  connection: Connection;
  onStop: (() => void) | undefined;
}) {
  const [sending, setSending] = useState(false);
  const chat = record?.chat;

  if (status.phase === "connecting" || status.phase === "reconnecting") {
    return (
      <html.div style={styles.header}>
        <Text size="base" tone="secondary" tabular>
          {status.phase === "connecting" ? "Connecting…" : status.reason}
        </Text>
      </html.div>
    );
  }

  if (status.phase === "exited") {
    const sendOutput = async (): Promise<void> => {
      if (chat === undefined) return;
      setSending(true);
      const output = (await terminal.text()).split("\n").slice(-OUTPUT_LINES).join("\n");
      await connection
        .call("chats.send", {
          chat,
          id: `entry_${crypto.randomUUID()}`,
          text: `\`\`\`\n${output}\n\`\`\``,
        })
        .catch((cause: unknown) => toast.error("Couldn't send", describeError(cause)));
      setSending(false);
    };

    return (
      <html.div style={styles.header}>
        <Text size="base" tone="secondary" tabular>
          {exitLine(status)}
        </Text>
        <html.div style={styles.actions}>
          {record === undefined || startedByAgent(record) ? null : (
            <Button
              variant="solid"
              icon="arrow.clockwise"
              size="lg"
              onClick={() => {
                terminal
                  .rerun()
                  .catch((cause: unknown) => toast.error("Couldn't rerun", describeError(cause)));
              }}
            >
              Rerun
            </Button>
          )}
          {chat === undefined ? null : (
            <Button
              icon="text.bubble"
              variant="outline"
              size="lg"
              loading={sending}
              onClick={() => void sendOutput()}
            >
              Send output to chat
            </Button>
          )}
        </html.div>
      </html.div>
    );
  }

  const { size } = status;
  const sized = `Sized for ${size.owner} · ${String(size.columns)} × ${String(size.rows)}`;

  if (onStop !== undefined) {
    return (
      <html.div style={styles.header}>
        <Text size="base" tone="secondary" tabular>
          {`Running · ${sized}`}
        </Text>
        <Button icon="stop.fill" variant="outline" size="lg" tone="danger" onClick={onStop}>
          Stop
        </Button>
      </html.div>
    );
  }

  if (size.yours) {
    return (
      <html.div style={styles.header}>
        <Button variant="outline" size="md" onClick={() => terminal.giveBack()}>
          Sized for this phone · Give back
        </Button>
      </html.div>
    );
  }

  return (
    <html.div style={styles.header}>
      <Text size="base" tone="secondary" tabular>
        {sized}
      </Text>
      {record === undefined ? null : (
        <Button variant="solid" icon="keyboard" size="lg" onClick={() => terminal.take()}>
          Type on this phone
        </Button>
      )}
    </html.div>
  );
}

function exitLine(status: Extract<TerminalStatus, { phase: "exited" }>): string {
  const how = status.code === null ? "Exited" : `Exited with code ${String(status.code)}`;

  if (status.exitedAt === null) return how;

  return `${how} · ${replyAge(status.exitedAt, Date.now())}`;
}

const styles = css.create({
  header: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: space.control,
    paddingBlock: space.slot,
  },
  actions: {
    display: "flex",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.control,
  },
});

const frame = StyleSheet.create({
  card: {
    flexGrow: 1,
    marginBottom: space.gutter,
    padding: space.slot,
    borderRadius: radii.groupedCard,
    borderCurve: "continuous",
    overflow: "hidden",
    backgroundColor: tileTints.black,
  },
});
