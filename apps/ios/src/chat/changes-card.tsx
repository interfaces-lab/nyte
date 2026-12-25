import { Keyboard, Pressable } from "react-native";
import { Link } from "expo-router";
import { css, html } from "react-strict-dom";
import type { ChatsCard, IdChat } from "@nyte-ai/sdk/server";
import { changesHref } from "../changes/changes-scope.ts";
import { DiffStat } from "../changes/diff-stat.tsx";
import { ActivityIcon } from "../ui/activity-icon.tsx";
import { Inset } from "../ui/layout.tsx";
import { Disclosure } from "../ui/row.tsx";
import { iconSizes, opacities, radii, sizes, space, textStyles, tokens } from "../ui/theme.ts";

export function ChangesCard({ card, chat }: { card: ChatsCard; chat: IdChat }) {
  const { added, removed } = card;
  const count = card.files.length + (card.more ?? 0);
  const files = count === 1 ? "1 file changed" : `${String(count)} files changed`;

  return (
    <Inset>
      <Link
        href={changesHref({
          chat,
          comparison:
            card.before === undefined || card.after === undefined
              ? undefined
              : { old: card.before, new: card.after },
        })}
        asChild
        onPress={() => Keyboard.dismiss()}
      >
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`${files}, ${String(added)} added, ${String(removed)} removed`}
        >
          {({ pressed }) => (
            <html.div style={[styles.card, pressed && styles.pressed]}>
              <html.div style={styles.mark}>
                <ActivityIcon kind="changes" />
              </html.div>
              <html.span style={[textStyles.cardButton, styles.label]}>{files}</html.span>
              <DiffStat added={added} removed={removed} />
              <Disclosure />
            </html.div>
          )}
        </Pressable>
      </Link>
    </Inset>
  );
}

const styles = css.create({
  card: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    minHeight: sizes.target,
    paddingInline: space.slot,
    borderRadius: radii.card,
    borderCurve: "continuous",
    backgroundColor: tokens.opaqueCard,
  },
  pressed: { opacity: opacities.pressed },
  mark: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: iconSizes.row,
  },
  label: { flexGrow: 1, flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
});
