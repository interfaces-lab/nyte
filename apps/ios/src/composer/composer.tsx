import { View } from "react-native";
import Animated from "react-native-reanimated";
import { Bar } from "../ui/layout.tsx";
import { AttachmentPopover } from "./attachment-popover.tsx";
import { ComposerCapsule } from "./composer-capsule.tsx";
import { ComposerContext } from "./composer-context.ts";
import { useCapsuleGeometry } from "./composer-geometry.ts";
import { useComposer } from "./composer-model.ts";
import { ComposerNotes } from "./composer-notes.tsx";
import type { ComposerTarget } from "./composer-target.ts";
import { SuggestionMenu } from "./suggestion-menu.tsx";

/**
 * The composer: `@` and `/` suggestions, the notes above the capsule, and the one glass capsule
 * across the screen's gutters, with the attachment popover over everything while it is open.
 */
export function Composer({ target, placeholder }: { target: ComposerTarget; placeholder: string }) {
  const geometry = useCapsuleGeometry();
  const composer = useComposer(target, geometry.card);
  const completion = composer.completion;

  return (
    <ComposerContext value={composer}>
      <Animated.View style={geometry.keyboardInset}>
        {completion === undefined ? null : (
          <SuggestionMenu
            completion={completion}
            onAccept={composer.accept}
            composerHeight={geometry.composerHeight}
            dock={geometry.card.dock}
          />
        )}
        <View onLayout={(event) => geometry.notes.set(event.nativeEvent.layout.height)}>
          <ComposerNotes />
        </View>
        <Bar align="end">
          <ComposerCapsule placeholder={placeholder} />
        </Bar>
        {composer.attachments.popover.shown ? <AttachmentPopover /> : null}
      </Animated.View>
    </ComposerContext>
  );
}
