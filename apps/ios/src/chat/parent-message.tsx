import { Keyboard, Pressable } from "react-native";
import { router } from "expo-router";
import { css, html } from "react-strict-dom";
import type { IdChat } from "@nyte-ai/sdk/server";
import { useServerFeeds } from "../inbox/server-feeds.tsx";
import { Inset } from "../ui/layout.tsx";
import { cards, opacities, radii, space, textStyles, tokens } from "../ui/theme.ts";
import { Markdown } from "./markdown.tsx";
import { transcript } from "./transcript-sizes.ts";

const PARENT_TITLE = "Parent agent";

/**
 * In a subagent's chat, a message its parent agent wrote: a pale block on the left, never the
 * person's bubble. Its heading names the parent and opens its chat.
 */
export function ParentMessage({ text, parent }: { text: string; parent: IdChat | undefined }) {
  const name = useChatTitle(parent) ?? PARENT_TITLE;

  return (
    <Inset end="text">
      <html.div style={styles.block}>
        {parent === undefined ? (
          <html.span style={textStyles.meta}>{`${name} asks`}</html.span>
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
              <html.span style={[textStyles.meta, pressed && styles.pressed]}>
                {`${name} asks`}
              </html.span>
            )}
          </Pressable>
        )}
        {/\S/u.test(text) ? <Markdown text={text} copyMessage /> : null}
      </html.div>
    </Inset>
  );
}

function useChatTitle(chat: IdChat | undefined): string | undefined {
  const chats = useServerFeeds().chats;

  if (chat === undefined || chats.status !== "ready") return undefined;
  const row = [...(chats.data.pinned ?? []), ...chats.data.chats].find(
    (entry) => entry.id === chat,
  );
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
