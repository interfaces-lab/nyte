import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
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
import type { StopControl } from "@nyte-ai/sdk/view";
import { Loader } from "../ui/loader.tsx";
import { useTheme, sizes, iconSizes, opacities, radii } from "../ui/theme.ts";
import { useComposerContext } from "./composer-context.ts";
import { FIELD } from "./composer-geometry.ts";

export function TrailingActions() {
  const { stop } = useComposerContext().trailing;

  return (
    <>
      {stop === undefined ? null : <StopAction control={stop} />}
      <MainAction />
    </>
  );
}

function ActionDisc({ prominent, children }: { prominent?: boolean; children: ReactNode }) {
  const theme = useTheme();

  return (
    <View style={[surface.disc, { backgroundColor: prominent ? theme.accent : theme.buttonFill }]}>
      {children}
    </View>
  );
}

function StopAction({ control }: { control: StopControl }) {
  const theme = useTheme();
  const composer = useComposerContext();
  const stopping = control === "stopping";

  return (
    <html.button
      aria-label={control === "force" ? "Force stop" : "Stop response"}
      aria-busy={stopping}
      disabled={stopping}
      onClick={composer.stop}
      style={[styles.slot, styles.plain]}
    >
      <ActionDisc>
        {stopping ? (
          <Loader size={iconSizes.activity} color={theme.label} />
        ) : (
          <SymbolView name="stop.fill" size={FIELD.stopMark} tintColor={theme.label} />
        )}
      </ActionDisc>
    </html.button>
  );
}

function MainAction() {
  const theme = useTheme();
  const composer = useComposerContext();
  const trailing = composer.trailing.main;

  switch (trailing.kind) {
    case "stop-dictation":
      return (
        <html.button
          aria-label="Stop dictation"
          onClick={composer.stopDictation}
          style={[styles.slot, styles.plain]}
        >
          <ActionDisc prominent>
            <SymbolView name="stop.fill" size={FIELD.stopMark} tintColor={theme.inkOnAccent} />
          </ActionDisc>
        </html.button>
      );
    case "busy":
      return (
        <html.button aria-label={trailing.label} aria-busy disabled style={styles.slot}>
          <ActionDisc>
            <Loader size={iconSizes.activity} color={theme.label} />
          </ActionDisc>
        </html.button>
      );
    case "send": {
      const disc = (
        <ActionDisc prominent>
          <SymbolView
            name="arrow.up"
            size={FIELD.arrow}
            weight="bold"
            tintColor={theme.inkOnAccent}
            style={trailing.blocked && { opacity: opacities.disabled }}
          />
        </ActionDisc>
      );

      if (!composer.chooses || trailing.blocked) {
        return (
          <html.button
            aria-label={trailing.label}
            disabled={trailing.blocked}
            onClick={() => composer.submit()}
            style={[styles.slot, styles.plain]}
          >
            {disc}
          </html.button>
        );
      }

      return (
        <html.div style={[styles.slot, styles.anchor]}>
          {disc}
          <Host style={StyleSheet.absoluteFill} ignoreSafeArea="all">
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
    case "dictate":
      return (
        <html.button
          aria-label="Dictate"
          disabled={trailing.disabled}
          onClick={composer.dictate}
          style={[styles.slot, styles.plain, trailing.disabled && styles.muted]}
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

const surface = StyleSheet.create({
  disc: {
    width: FIELD.trailingDisc,
    height: FIELD.trailingDisc,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.capsule,
  },
});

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
  },
  plain: { opacity: { default: 1, ":active": opacities.pressed } },
  muted: { opacity: opacities.disabled },
  anchor: { position: "relative" },
});
