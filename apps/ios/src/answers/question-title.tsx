import { useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { css, html } from "react-strict-dom";
import { Button } from "../ui/button.tsx";
import { space, textStyles, typeScale, useTheme } from "../ui/theme.ts";
import { askStyles } from "./ask-card.tsx";

const UNCONSTRAINED = { position: "absolute", top: 0, right: 0, left: 0 } as const;

const SHOWN_LINES = 4.5;

const CRISP_LINES = 2;

/** A question's title: up to four and a half lines, a longer one fading out under Show More. */
export function QuestionTitle({ id, text }: { id: string; text: string }) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const [natural, setNatural] = useState<number>();
  const [expanded, setExpanded] = useState(false);
  const lineHeight = typeScale.title.lineHeight * fontScale;
  const shown = SHOWN_LINES * lineHeight;
  const long = natural !== undefined && natural > shown;
  const cut = long && !expanded;
  const surface = theme.opaqueCard;

  return (
    <>
      <View>
        <View style={cut ? { height: shown, overflow: "hidden" } : undefined}>
          <View
            style={cut ? UNCONSTRAINED : undefined}
            onLayout={(event) => setNatural(event.nativeEvent.layout.height)}
          >
            <html.h2 id={id} style={[textStyles.title, askStyles.flush]}>
              {text}
            </html.h2>
          </View>
        </View>
        {cut ? (
          <>
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                top: CRISP_LINES * lineHeight,
                right: 0,
                bottom: 0,
                left: 0,
                backgroundImage: `linear-gradient(180deg, ${surface}00 0%, ${surface} ${String(100 / (SHOWN_LINES - CRISP_LINES))}%)`,
              }}
            />
            <html.div style={styles.more}>
              <Button variant="ghost" onClick={() => setExpanded(true)}>
                Show More
              </Button>
            </html.div>
          </>
        ) : null}
      </View>
      {long && expanded ? (
        <html.div style={askStyles.plain}>
          <Button variant="ghost" onClick={() => setExpanded(false)}>
            Show Less
          </Button>
        </html.div>
      ) : null}
    </>
  );
}

const styles = css.create({
  more: { position: "absolute", bottom: 0, left: -space.sheet },
});
