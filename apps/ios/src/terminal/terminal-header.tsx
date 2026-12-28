import { useSyncExternalStore } from "react";
import { useWindowDimensions, View } from "react-native";
import { Stack } from "expo-router/stack";
import { css, html } from "react-strict-dom";
import type { TerminalsTerminal } from "@nyte-ai/sdk/server";
import { Text } from "@nyte-ai/ui/text";
import type { TerminalConnection } from "../../modules/nyte-terminal/src/terminal-connection.ts";
import { GlassSurface } from "../ui/glass.tsx";
import { useClockValue } from "../ui/second-clock.ts";
import { providerTile, sizes, space, textStyles, textTones } from "../ui/theme.ts";
import type { TerminalActions } from "./terminal-actions.ts";
import { startedByAgent, terminalNote, terminalState, terminalTitle } from "./terminal-list.ts";
import { TerminalTile } from "./terminal-tile.tsx";
import { fontSizes } from "./terminal-transport.ts";

const MINUTE = 60_000;

const BAR_ITEM_SPAN = space.sheet + sizes.target + space.control;

const TILE_INSET = (sizes.target - providerTile.title.size) / 2;

function TerminalHeading({
  terminal,
  connection,
}: {
  terminal: TerminalsTerminal | undefined;
  connection: TerminalConnection;
}) {
  const status = useSyncExternalStore(connection.subscribe, connection.snapshot);
  const programTitle = useSyncExternalStore(connection.subscribe, connection.title);
  const now = useClockValue(status.phase === "exited", (time) => time - (time % MINUTE));
  const maxWidth = useWindowDimensions().width - 2 * BAR_ITEM_SPAN;
  const title = terminal === undefined ? "Shell" : terminalTitle(terminal, programTitle);
  const failed =
    status.phase === "exited" &&
    terminal !== undefined &&
    terminalState(terminal).status === "failed";

  return (
    <GlassSurface variant="compact">
      <html.div style={styles.capsule(maxWidth)}>
        <TerminalTile terminal={terminal} />
        <View style={frame.names}>
          <html.span role="heading" style={[textStyles.cardButtonStrong, styles.line, styles.name]}>
            {title}
          </html.span>
          <Text size="sm" tone="secondary" tabular style={[styles.line, styles.note]}>
            <html.span style={failed && textTones.errorInk}>
              {terminalNote(terminal, status, now)}
            </html.span>
          </Text>
        </View>
      </html.div>
    </GlassSurface>
  );
}

// WARNING: the native stack calls headerTitle as a function, so hooks there would be the screen's. Return an element.
export function renderHeading(
  terminal: TerminalsTerminal | undefined,
  connection: TerminalConnection,
) {
  return () => <TerminalHeading terminal={terminal} connection={connection} />;
}

export function TerminalMenu({
  terminal,
  connection,
  actions,
  host,
  fontSize,
  onFontSize,
  onSend,
}: {
  terminal: TerminalsTerminal;
  connection: TerminalConnection;
  actions: TerminalActions;
  host: string;
  fontSize: number;
  onFontSize: (size: number) => void;
  onSend: (() => void) | undefined;
}) {
  const status = useSyncExternalStore(connection.subscribe, connection.snapshot);
  const job = startedByAgent(terminal);
  const running = terminal.exit === undefined;
  const yours = status.phase === "live" && status.size.yours;

  return (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Terminal options">
        <Stack.Toolbar.Menu inline>
          {job ? null : (
            <Stack.Toolbar.MenuAction icon="pencil" onPress={() => actions.rename(terminal)}>
              Rename…
            </Stack.Toolbar.MenuAction>
          )}
          <Stack.Toolbar.MenuAction icon="text.cursor" onPress={() => connection.showText()}>
            Select Text…
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="arrow.clockwise" onPress={() => connection.refresh()}>
            Refresh Screen
          </Stack.Toolbar.MenuAction>
          {onSend === undefined ? null : (
            <Stack.Toolbar.MenuAction icon="text.bubble" onPress={onSend}>
              Send Output to Chat
            </Stack.Toolbar.MenuAction>
          )}
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.Menu inline>
          <Stack.Toolbar.Menu icon="textformat.size" title="Text Size">
            <Stack.Toolbar.MenuAction
              icon="textformat.size.larger"
              disabled={fontSize >= fontSizes.largest}
              onPress={() => onFontSize(Math.min(fontSizes.largest, fontSize + fontSizes.step))}
            >
              Larger
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction
              icon="textformat.size.smaller"
              disabled={fontSize <= fontSizes.smallest}
              onPress={() => onFontSize(Math.max(fontSizes.smallest, fontSize - fontSizes.step))}
            >
              Smaller
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction
              icon="arrow.counterclockwise"
              disabled={fontSize === fontSizes.usual}
              onPress={() => onFontSize(fontSizes.usual)}
            >
              Default Size
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
          {yours && !job ? (
            <Stack.Toolbar.MenuAction
              icon="macbook"
              onPress={() => {
                connection.blur();
                connection.giveBack();
              }}
            >
              {`Use ${host}’s Size`}
            </Stack.Toolbar.MenuAction>
          ) : null}
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.Menu inline>
          {running && !job ? (
            <Stack.Toolbar.MenuAction icon="stop.circle" onPress={() => actions.stop(terminal)}>
              Stop
            </Stack.Toolbar.MenuAction>
          ) : null}
          {job ? null : (
            <Stack.Toolbar.MenuAction
              icon="xmark.circle"
              destructive
              onPress={() => actions.close(terminal)}
            >
              Close Terminal
            </Stack.Toolbar.MenuAction>
          )}
        </Stack.Toolbar.Menu>
      </Stack.Toolbar.Menu>
    </Stack.Toolbar>
  );
}

const frame = { names: { flexShrink: 1, minWidth: 0 } } as const;

const styles = css.create({
  capsule: (maxWidth: number) => ({
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    height: sizes.target,
    maxWidth,
    paddingInlineStart: TILE_INSET,
    paddingInlineEnd: sizes.chipPadding,
  }),
  line: { lineClamp: 1, textAlign: "start" },
  name: { lineHeight: "18px" },
  note: { lineHeight: "15px" },
});
