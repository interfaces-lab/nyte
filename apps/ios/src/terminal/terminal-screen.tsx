import { useState, useSyncExternalStore } from "react";
import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { css, html } from "react-strict-dom";
import { Terminal } from "../../modules/nyte-terminal/src/terminal.tsx";
import { TerminalConnection } from "../../modules/nyte-terminal/src/terminal-connection.ts";
import type { TerminalStatus } from "../../modules/nyte-terminal/src/terminal-connection.ts";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { TerminalsTerminal } from "@nyte-ai/sdk/server";
import { DEVICE_NAME } from "../computers/host-context.tsx";
import { Button } from "../ui/button.tsx";
import { Inset, Screen } from "../ui/layout.tsx";
import { radii, space, textStyles, textTones, tokens } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { useTerminalActions, useTerminals } from "./terminal-actions.ts";
import type { TerminalActions } from "./terminal-actions.ts";
import { startedByAgent, terminalTitle } from "./terminal-list.ts";
import { terminalClient, terminalTransport } from "./terminal-transport.ts";
import type { TerminalTransport } from "./terminal-transport.ts";

const OUTPUT_LINES = 200;

/**
 * A terminal on the server at `address`, over the app's `connection`. While another device owns
 * its size it is drawn at that size, scaled to fit; Type on this phone takes the size, and Give
 * back returns it. `take` asks for the size as soon as the view measures, for a shell this phone
 * just started. A job an agent started is only watched, with Stop. Once the program exits the
 * screen stays, with Rerun for a shell and Send output to chat. Stop and Close are in its menu.
 */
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
  const [transport] = useState(() => terminalTransport(connection, address));
  const [terminal] = useState(
    () =>
      new TerminalConnection({
        terminal: id,
        server: transport.connection,
        open: transport.open,
        client: terminalClient(),
        name: DEVICE_NAME,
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
        <Screen centered readingColumn>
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
    <html.div style={styles.screen}>
      <Stack.Screen
        options={{ title: record === undefined ? "Terminal" : terminalTitle(record) }}
      />
      {record === undefined ? null : <TerminalMenu record={record} actions={actions} />}
      <Inset>
        <TerminalHeader
          status={status}
          record={record}
          terminal={terminal}
          transport={transport}
          onStop={job && record !== undefined ? () => actions.stop(record) : undefined}
        />
      </Inset>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <Inset>
          <html.div style={styles.card}>
            <Terminal
              terminal={terminal}
              readOnly={record === undefined || job}
              style={{ flex: 1 }}
            />
          </html.div>
        </Inset>
      </KeyboardAvoidingView>
    </html.div>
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
  transport,
  onStop,
}: {
  status: TerminalStatus;
  record: TerminalsTerminal | undefined;
  terminal: TerminalConnection;
  transport: TerminalTransport;
  onStop: (() => void) | undefined;
}) {
  const [sending, setSending] = useState(false);
  const chat = record?.chat;

  if (status.phase === "connecting" || status.phase === "reconnecting") {
    return (
      <html.div style={styles.header}>
        <html.span style={[textStyles.meta, textTones.secondaryLabel]}>
          {status.phase === "connecting" ? "Connecting…" : status.reason}
        </html.span>
      </html.div>
    );
  }

  if (status.phase === "exited") {
    const sendOutput = async (): Promise<void> => {
      if (chat === undefined) return;
      setSending(true);
      const output = (await terminal.text()).split("\n").slice(-OUTPUT_LINES).join("\n");
      await transport.connection
        .call("chats.send", {
          chat,
          id: `entry_${crypto.randomUUID()}`,
          text: `\`\`\`\n${output}\n\`\`\``,
        })
        .catch(() => undefined);
      setSending(false);
    };

    return (
      <html.div style={styles.header}>
        <html.span style={[textStyles.meta, textTones.secondaryLabel]}>
          {exitLine(status)}
        </html.span>
        <html.div style={styles.actions}>
          {record === undefined || startedByAgent(record) ? null : (
            <Button
              label="Rerun"
              systemImage="arrow.clockwise"
              size="regular"
              onPress={() => void terminal.rerun().catch(() => undefined)}
            />
          )}
          {chat === undefined ? null : (
            <Button
              label="Send output to chat"
              systemImage="text.bubble"
              variant="secondary"
              size="regular"
              busy={sending}
              onPress={() => void sendOutput()}
            />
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
        <html.span style={[textStyles.meta, textTones.secondaryLabel]}>
          {`Running · ${sized}`}
        </html.span>
        <Button
          label="Stop"
          systemImage="stop.fill"
          variant="secondary"
          size="regular"
          destructive
          onPress={onStop}
        />
      </html.div>
    );
  }

  if (size.yours) {
    return (
      <html.div style={styles.header}>
        <Button
          label="Sized for this phone · Give back"
          variant="secondary"
          size="small"
          onPress={() => terminal.giveBack()}
        />
      </html.div>
    );
  }

  return (
    <html.div style={styles.header}>
      <html.span style={[textStyles.meta, textTones.secondaryLabel]}>{sized}</html.span>
      {record === undefined ? null : (
        <Button
          label="Type on this phone"
          systemImage="keyboard"
          size="regular"
          onPress={() => terminal.take()}
        />
      )}
    </html.div>
  );
}

function exitLine(status: Extract<TerminalStatus, { phase: "exited" }>): string {
  const how = status.code === null ? "Exited" : `Exited with code ${String(status.code)}`;

  if (status.exitedAt === null) return how;
  const minutes = Math.round((status.exitedAt - Date.now()) / 60_000);
  const ago =
    Math.abs(minutes) < 1
      ? "just now"
      : new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(
          Math.abs(minutes) < 60 ? minutes : Math.round(minutes / 60),
          Math.abs(minutes) < 60 ? "minute" : "hour",
        );

  return `${how} · ${ago}`;
}

const styles = css.create({
  screen: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    backgroundColor: tokens.paper,
  },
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
  card: {
    display: "flex",
    flexGrow: 1,
    marginBottom: space.gutter,
    borderRadius: radii.code,
    overflow: "hidden",
    backgroundColor: tokens.elevated,
  },
});
