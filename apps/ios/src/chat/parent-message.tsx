import { Keyboard, Pressable } from "react-native";
import { router } from "expo-router";
import { css, html } from "react-strict-dom";
import { modelChipLabel, useModels } from "../composer/remote-models.ts";
import { Inset } from "../ui/layout.tsx";
import { cards, opacities, radii, space, tokens } from "../ui/theme.ts";
import { Markdown } from "./markdown.tsx";
import type { TranscriptRow } from "./transcript-items.ts";
import { transcript } from "./transcript-sizes.ts";
import { Text } from "@nyte-ai/ui/text";

export function ParentMessage({ row }: { row: Extract<TranscriptRow, { kind: "parent" }> }) {
  const { text, parent, model, note } = row;
  const models = useModels();
  const name =
    model === undefined
      ? "parent agent"
      : (modelChipLabel(models, { model, thinking: undefined })?.name ?? model.id);
  const sender = `Sent by ${name}`;

  return (
    <Inset start="composer" end="text">
      <html.div style={styles.block}>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={sender}
          accessibilityHint="Opens its chat"
          onPress={() => {
            Keyboard.dismiss();
            router.dismissTo(`/chat/${parent}`);
          }}
        >
          {({ pressed }) => (
            <Text size="base" tone="secondary" tabular style={pressed && styles.pressed}>
              {sender}
            </Text>
          )}
        </Pressable>
        <Markdown text={text} copyMessage />
        {note === undefined ? null : (
          <Text size="base" tone="secondary" tabular>
            {note}
          </Text>
        )}
      </html.div>
    </Inset>
  );
}

const styles = css.create({
  block: {
    display: "flex",
    flexDirection: "column",
    gap: cards.headerGap,
    paddingTop: transcript.bubbleBlock,
    paddingBottom: space.slot,
    paddingInline: space.gutter,
    borderRadius: radii.bubble,
    borderCurve: "continuous",
    backgroundColor: tokens.opaqueCard,
  },
  pressed: { opacity: opacities.pressed },
});
