import type { Delivery } from "@nyte-ai/sdk";
import { Pressable } from "react-native";
import { css, html } from "react-strict-dom";
import { ContextRow } from "../chat/context-row.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { haptic } from "../ui/haptics.ts";
import { Loader } from "../ui/loader.tsx";
import {
  useTheme,
  space,
  sizes,
  iconSizes,
  opacities,
  textStyles,
  textTones,
} from "../ui/theme.ts";
import type { SessionTarget } from "./composer-target.ts";

const STOP_SLOP = (sizes.target - iconSizes.status) / 2;

/**
 * The lines above the field that belong to a running chat: the head it answers on, and how a typed
 * message reaches the run. While the field holds text, Send takes the trailing slot, so Stop moves
 * here.
 */
export function ComposerControls({
  session,
  switchesHead,
  hinted,
  delivery,
}: {
  session: SessionTarget;
  switchesHead: boolean;
  hinted: boolean;
  delivery: Delivery;
}) {
  const theme = useTheme();

  return (
    <>
      {switchesHead ? (
        <ContextRow
          head={session.head}
          heads={session.heads}
          onChooseHead={(head) => {
            const name = session.heads.find((candidate) => candidate === head);

            if (name !== undefined) session.onChooseHead(name);
          }}
        />
      ) : null}
      {hinted ? (
        <html.div style={styles.hint}>
          <Glyph
            name={delivery === "queue" ? "text.alignleft" : "arrow.turn.up.right"}
            size="chip"
          />
          <html.span style={[textStyles.meta, styles.text]}>
            <html.span style={textTones.label}>
              {delivery === "queue" ? "Queue" : "Steer"}
            </html.span>
            {delivery === "queue"
              ? " · sends when this run ends"
              : " · changes the current response"}
          </html.span>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Stop response"
            accessibilityState={{ busy: session.stopping, disabled: session.stopping }}
            disabled={session.stopping}
            hitSlop={STOP_SLOP}
            onPress={() => {
              haptic("rigid");
              session.onStop();
            }}
          >
            {({ pressed }) =>
              session.stopping ? (
                <Loader size={iconSizes.status} color={theme.secondaryLabel} />
              ) : (
                <html.span style={[textStyles.meta, textTones.label, pressed && styles.pressed]}>
                  Stop
                </html.span>
              )
            }
          </Pressable>
        </html.div>
      ) : null}
    </>
  );
}

const styles = css.create({
  hint: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.glyphLabel,
  },
  text: { flexGrow: 1, flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
  pressed: { opacity: opacities.pressed },
});
