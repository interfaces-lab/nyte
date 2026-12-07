import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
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
 * The composer: `@` and `/` suggestions, the notes above the capsule, and the one glass capsule
 * across the screen's gutters, whose + opens the attachment surface. `options` sit on the capsule's
 * controls line beside the +, such as the project, model and thinking a chat runs with. The suggestions float over
 * the transcript, outside the composer's measured height, so opening them never moves it, and
 * step aside while the attachment surface is open. The space it keeps clear at the bottom lets
 * touches through, to the tab row the Home dock draws there.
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
  const geometry = useCapsuleGeometry();
  const composer = useComposer(target, geometry.card, shortcutsEnabled);
  const completion = composer.attachments.surface.shown ? undefined : composer.completion;

  return (
    <ComposerContext value={composer}>
      <View pointerEvents="box-none" style={geometry.homeIndicatorPadding}>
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
        <Bar align="end">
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
