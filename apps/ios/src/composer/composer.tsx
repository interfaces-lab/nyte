import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useIsFocused } from "expo-router";
import { Bar } from "../ui/layout.tsx";
import { ComposerCapsule } from "./composer-capsule.tsx";
import { ComposerContext } from "./composer-context.ts";
import { ComposerDropZone } from "./composer-drop-zone.tsx";
import { useCapsuleGeometry } from "./composer-geometry.ts";
import { useComposer } from "./composer-model.ts";
import { ComposerNotes } from "./composer-notes.tsx";
import type { ComposerTarget } from "./composer-target.ts";
import { SuggestionMenu } from "./suggestion-menu.tsx";

/**
 * One stable editor, its attachment controls and the suggestions above it. Model and project
 * options appear above the input row while composing. The transparent dock passes touches to
 * the navigation tray below it.
 */
export function Composer({
  target,
  placeholder,
  options,
  shortcutsEnabled = true,
}: {
  target: ComposerTarget;
  placeholder: string;
  options?: ReactNode;
  shortcutsEnabled?: boolean;
}) {
  const focused = useIsFocused() && shortcutsEnabled;
  const geometry = useCapsuleGeometry(focused);
  const composer = useComposer(target, geometry.card, shortcutsEnabled);
  const overlayOpen =
    composer.attachments.surface.shown || composer.attachments.tray.phase !== "hidden";
  const completion = overlayOpen ? undefined : composer.completion;

  return (
    <ComposerContext value={composer}>
      <View pointerEvents="box-none">
        {completion === undefined ? null : (
          <View style={frame.anchor}>
            <View style={frame.above}>
              <SuggestionMenu
                completion={completion}
                onAccept={composer.accept}
                composerHeight={geometry.composerHeight}
                dock={geometry.card.dock}
              />
            </View>
          </View>
        )}
        <View onLayout={(event) => geometry.notes.set(event.nativeEvent.layout.height)}>
          <ComposerNotes />
        </View>
        <Bar align="end" inset="composer">
          <ComposerDropZone>
            <ComposerCapsule
              placeholder={placeholder}
              options={options}
              onPlace={geometry.placeCapsule}
            />
          </ComposerDropZone>
        </Bar>
      </View>
    </ComposerContext>
  );
}

const frame = StyleSheet.create({
  anchor: { height: 0 },
  above: { position: "absolute", start: 0, end: 0, bottom: 0 },
});
