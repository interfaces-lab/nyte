import { useState, useSyncExternalStore } from "react";
import Constants from "expo-constants";
import { Stack } from "expo-router/stack";
import { useQuery } from "@tanstack/react-query";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { css, html } from "react-strict-dom";
import { Terminal } from "../../modules/nyte-terminal/src/terminal.tsx";
import { TerminalConnection } from "../../modules/nyte-terminal/src/terminal-connection.ts";
import type { TerminalStatus } from "../../modules/nyte-terminal/src/terminal-connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { Button } from "../ui/button.tsx";
import { Inset } from "../ui/layout.tsx";
import { radii, space, textStyles, textTones, tokens } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { terminalClient, terminalTransport } from "./terminal-transport.ts";
import type { TerminalTransport } from "./terminal-transport.ts";

const OUTPUT_LINES = 200;

/**
 * A terminal on the host. While another device owns its size it is drawn at that size, scaled to
 * fit; Type on this phone takes the size, and Give back returns it. Once the program exits the
 * screen stays, with Rerun and Send output to chat.
 */
export function TerminalScreen({ id }: { id: string }) {
  const { host } = useHost();
  const [transport] = useState(() => terminalTransport(host.url));
  const [terminal] = useState(
    () =>
      new TerminalConnection({
        terminal: id,
        server: transport.connection,
        open: transport.open,
        client: terminalClient(),
        name: Constants.deviceName ?? "iPhone",
      }),
  );
  const status = useSyncExternalStore(terminal.subscribe, terminal.snapshot);
  const record = useQuery({
    queryKey: ["terminal", host.id, id],
    queryFn: async () => {
      const listed = await transport.connection.call("terminals.list", {});

      return listed.terminals.find((candidate) => candidate.id === id) ?? null;
    },
  });

  useMountEffect(() => () => transport.connection.close());

  const command = record.data?.command ?? "";

  return (
    <html.div style={styles.screen}>
      <Stack.Screen options={{ title: command === "" ? "Terminal" : command }} />
      <Inset>
        <TerminalHeader
          status={status}
          command={command}
          chat={record.data?.chat}
          terminal={terminal}
          transport={transport}
        />
      </Inset>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <Inset>
          <html.div style={styles.card}>
            <Terminal terminal={terminal} style={{ flex: 1 }} />
          </html.div>
        </Inset>
      </KeyboardAvoidingView>
    </html.div>
  );
}

function TerminalHeader({
  status,
  command,
  chat,
  terminal,
  transport,
}: {
  status: TerminalStatus;
  command: string;
  chat: string | undefined;
  terminal: TerminalConnection;
  transport: TerminalTransport;
}) {
  const [sending, setSending] = useState(false);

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
          <Button
            label={command === "" ? "Rerun" : `Rerun ${command}`}
            systemImage="arrow.clockwise"
            size="regular"
            onPress={() => void terminal.rerun().catch(() => undefined)}
          />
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
      <html.span style={[textStyles.meta, textTones.secondaryLabel]}>
        {`Sized for ${size.owner} · ${String(size.columns)} × ${String(size.rows)}`}
      </html.span>
      <Button
        label="Type on this phone"
        systemImage="keyboard"
        size="regular"
        onPress={() => terminal.take()}
      />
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
