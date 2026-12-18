import { Keyboard, Pressable } from "react-native";
import { router } from "expo-router";
import { css, html } from "react-strict-dom";
import type { IdChat } from "@nyte-ai/sdk/server";
import { useServerFeeds } from "../inbox/server-feeds.tsx";
import { Inset } from "../ui/layout.tsx";
import { cards, opacities, radii, space, tokens } from "../ui/theme.ts";
import { Markdown } from "./markdown.tsx";
import { transcript } from "./transcript-sizes.ts";
import { Text } from "@nyte-ai/ui/text";

const PARENT_TITLE = "Parent agent";

/**
 * In a subagent's chat, a message its parent agent wrote: a pale block on the left, never the
 * person's bubble. Its heading names the parent and opens its chat.
 */
export function ParentMessage({ text, parent }: { text: string; parent: IdChat | undefined }) {
  const name = useChatTitle(parent) ?? PARENT_TITLE;

  return (
    <Inset start="composer" end="text">
      <html.div style={styles.block}>
        {parent === undefined ? (
          <Text size="base" tone="secondary" tabular>{`${name} asks`}</Text>
        ) : (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={`${name} asks`}
            accessibilityHint="Opens its chat"
            onPress={() => {
              Keyboard.dismiss();
              router.dismissTo(`/chat/${parent}`);
            }}
          >
            {({ pressed }) => (
              <Text size="base" tone="secondary" tabular style={pressed && styles.pressed}>
                {`${name} asks`}
              </Text>
            )}
          </Pressable>
        )}
        {/\S/u.test(text) ? <Markdown text={text} copyMessage /> : null}
      </html.div>
    </Inset>
  );
}

function useChatTitle(chat: IdChat | undefined): string | undefined {
  const row = useServerFeeds().listed.find((entry) => entry.id === chat);
  const title = row?.title.trim();

  return title === "" ? undefined : title;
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
