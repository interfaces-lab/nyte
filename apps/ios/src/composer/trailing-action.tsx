import { StyleSheet } from "react-native";
import { Host } from "@expo/ui";
import { Button, HStack, Menu, Spacer } from "@expo/ui/swift-ui";
import {
  accessibilityHint,
  accessibilityLabel,
  buttonStyle,
  contentShape,
  frame,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import { SymbolView } from "expo-symbols";
import { css, html } from "react-strict-dom";
import { Loader } from "../ui/loader.tsx";
import { tokens, useTheme, sizes, iconSizes, radii, opacities } from "../ui/theme.ts";
import { useComposerContext } from "./composer-context.ts";
import { FIELD } from "./composer-geometry.ts";

const BUSY_OPACITY = 0.5;

const BLOCKED_OPACITY = 0.2;

/** The capsule's trailing slot: the mic at rest, Send once there is something to send, Stop while the agent runs. */
export function TrailingAction() {
  const theme = useTheme();
  const composer = useComposerContext();
  const trailing = composer.trailing;

  switch (trailing.kind) {
    case "stop-dictation":
      return (
        <html.button
          aria-label="Stop dictation"
          onClick={composer.stopDictation}
          style={styles.slot}
        >
          <html.div style={[styles.disc, styles.dictating]}>
            <SymbolView name="stop.fill" size={FIELD.stopMark} tintColor={theme.inkOnSolid} />
          </html.div>
        </html.button>
      );
    case "busy":
      return (
        <html.button aria-label={trailing.label} aria-busy disabled style={styles.slot}>
          <html.div style={[styles.disc, styles.strong, styles.busy]}>
            <Loader size={iconSizes.activity} color={theme.inkOnStrong} />
          </html.div>
        </html.button>
      );
    case "send": {
      const disc = (
        <html.div style={[styles.disc, styles.strong, trailing.blocked && styles.blocked]}>
          <SymbolView
            name="arrow.up"
            size={FIELD.arrow}
            weight="bold"
            tintColor={theme.inkOnStrong}
          />
        </html.div>
      );

      if (!composer.chooses || trailing.blocked) {
        return (
          <html.button
            aria-label={trailing.label}
            disabled={trailing.blocked}
            onClick={() => composer.submit()}
            style={styles.slot}
          >
            {disc}
          </html.button>
        );
      }

      return (
        <html.div style={[styles.slot, styles.anchor]}>
          {disc}
          <Host style={StyleSheet.absoluteFill}>
            <Menu
              onPrimaryAction={() => composer.submit()}
              label={
                <HStack
                  modifiers={[
                    frame({ maxWidth: Infinity, maxHeight: Infinity }),
                    contentShape(shapes.rectangle()),
                  ]}
                >
                  <Spacer />
                </HStack>
              }
              modifiers={[
                buttonStyle("plain"),
                accessibilityLabel(trailing.label),
                accessibilityHint("Hold to steer or queue it"),
              ]}
            >
              <Button
                label="Steer"
                systemImage="arrow.turn.down.right"
                onPress={() => composer.submit("steer")}
              />
              <Button
                label="Queue"
                systemImage="text.line.last.and.arrowtriangle.forward"
                onPress={() => composer.submit("queue")}
              />
            </Menu>
          </Host>
        </html.div>
      );
    }
    case "stop": {
      const stopping = trailing.control === "stopping";
      const force = trailing.control === "force";

      return (
        <html.button
          aria-label={force ? "Force stop" : "Stop response"}
          aria-busy={stopping}
          disabled={stopping}
          onClick={composer.stop}
          style={styles.slot}
        >
          <html.div style={[styles.disc, styles.strong, stopping && styles.busy]}>
            {stopping ? (
              <Loader size={iconSizes.activity} color={theme.inkOnStrong} />
            ) : (
              <SymbolView name="stop.fill" size={FIELD.stopMark} tintColor={theme.inkOnStrong} />
            )}
          </html.div>
        </html.button>
      );
    }
    case "dictate":
      return (
        <html.button
          aria-label="Dictate"
          disabled={trailing.disabled}
          onClick={composer.dictate}
          style={[styles.slot, trailing.disabled && styles.muted]}
        >
          <SymbolView
            name="mic"
            size={iconSizes.navigation}
            weight="regular"
            tintColor={theme.label}
          />
        </html.button>
      );
    default: {
      const exhaustive: never = trailing;

      return exhaustive;
    }
  }
}

const styles = css.create({
  slot: {
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    width: sizes.target,
    height: sizes.target,
    borderWidth: 0,
    padding: 0,
    backgroundColor: "transparent",
    opacity: { default: 1, ":active": opacities.pressed },
  },
  muted: { opacity: opacities.disabled },
  disc: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: FIELD.trailingDisc,
    height: FIELD.trailingDisc,
    borderRadius: radii.capsule,
  },
  strong: { backgroundColor: tokens.strongAction },
  dictating: { backgroundColor: tokens.link },
  busy: { opacity: BUSY_OPACITY },
  anchor: { position: "relative" },
  blocked: { opacity: BLOCKED_OPACITY },
});
