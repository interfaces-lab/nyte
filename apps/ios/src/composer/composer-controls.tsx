import { View } from "react-native";
import { SymbolView } from "expo-symbols";
import { css, html } from "react-strict-dom";
import { controls, radii, spacing, textStyles, tokens, useTheme } from "../ui/theme.ts";
import type { ComposerTarget } from "./composer-target.ts";
import { ContextRow } from "../chat/context-row.tsx";
import { Loader } from "../ui/loader.tsx";

export function ComposerControls({
  target,
  expanded,
  onHeight,
}: {
  target: ComposerTarget;
  expanded: boolean;
  onHeight: (height: number) => void;
}) {
  const theme = useTheme();
  const session = target.kind === "session" ? target : undefined;
  const stopping = session?.stopping ?? false;
  const switchesHead = expanded && session !== undefined && session.heads.length > 1;

  return (
    <View onLayout={(event) => onHeight(event.nativeEvent.layout.height)}>
      {switchesHead || session?.running ? (
        <html.div style={styles.row}>
          {switchesHead ? (
            <html.div style={styles.context}>
              <ContextRow
                head={session.head}
                heads={session.heads}
                onChooseHead={(head) => {
                  const name = session.heads.find((candidate) => candidate === head);

                  if (name !== undefined) session.onChooseHead(name);
                }}
              />
            </html.div>
          ) : (
            <html.div style={styles.spacer} />
          )}
          {session?.running ? (
            <html.button
              aria-label="Stop response"
              aria-busy={stopping}
              disabled={stopping}
              onClick={() => session.onStop()}
              style={styles.stop}
            >
              {stopping ? (
                <Loader size={20} color={theme.muted} />
              ) : (
                <SymbolView name="stop.fill" size={controls.iconSm} tintColor={theme.foreground} />
              )}
              <html.span style={[textStyles.label, styles.stopLabel]}>Stop</html.span>
            </html.button>
          ) : null}
        </html.div>
      ) : null}
    </View>
  );
}

const styles = css.create({
  row: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  context: { flexGrow: 1, flexShrink: 1, minWidth: 0, paddingInline: spacing.md },
  spacer: { flexGrow: 1 },
  stop: {
    display: "flex",
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: spacing.xs,
    minWidth: controls.touchTarget,
    minHeight: controls.touchTarget,
    paddingInline: spacing.md,
    borderWidth: 0,
    borderRadius: radii.pill,
    backgroundColor: tokens.fill,
    opacity: {
      default: 1,
      ":active": controls.pressedOpacity,
      ":disabled": controls.disabledOpacity,
    },
  },
  stopLabel: { color: tokens.foreground },
});
