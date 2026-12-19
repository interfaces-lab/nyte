import { router } from "expo-router";
import { ScrollView, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { GlassButton } from "../ui/glass-button.tsx";
import { Inset } from "../ui/layout.tsx";
import { sizes, space, textStyles, textTones, tokens } from "../ui/theme.ts";
import { PAIR_COPY } from "./connect-copy.ts";
import { useActiveHost } from "./host-context.tsx";
import { AppMark } from "./nyte-mark.tsx";

/**
 * The first screen with no host saved: the app mark, how to pair, and the two ways in. A notice
 * explains when saved hosts couldn't be read, such as
 * hosts an older Nyte paired with.
 */
export function WelcomeScreen() {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const active = useActiveHost();
  const notice = active.kind === "pairing" ? active.notice : undefined;

  return (
    <ScrollView contentInsetAdjustmentBehavior="never" contentContainerStyle={scrollContent}>
      <html.div style={[styles.page(height), styles.safeArea(insets.top, insets.bottom)]}>
        <html.div style={styles.middle}>
          <Inset>
            <html.div style={styles.intro}>
              <html.div style={styles.mark}>
                <AppMark />
              </html.div>
              <html.p role="heading" style={[textStyles.title, styles.centered]}>
                {PAIR_COPY.title}
              </html.p>
              <html.p style={[textStyles.content, textTones.secondaryLabel, styles.centered]}>
                {PAIR_COPY.body}
              </html.p>
            </html.div>
          </Inset>
        </html.div>
        <Inset start="sheet" end="sheet">
          <html.div style={styles.actions}>
            {notice === undefined ? null : (
              <html.p
                role="alert"
                style={[textStyles.content, textTones.secondaryLabel, styles.notice]}
              >
                {notice}
              </html.p>
            )}
            <GlassButton
              label="Scan Pairing Code"
              size="large"
              prominent
              onPress={() => router.push("/scan")}
            />
            <GlassButton
              label="Paste Pairing Link"
              size="large"
              onPress={() => router.push("/connect")}
            />
          </html.div>
        </Inset>
      </html.div>
    </ScrollView>
  );
}

const scrollContent = { flexGrow: 1 } as const;

const styles = css.create({
  page: (minHeight: number) => ({
    display: "flex",
    flexDirection: "column",
    boxSizing: "border-box",
    minHeight,
    backgroundColor: tokens.paper,
  }),
  safeArea: (top: number, bottom: number) => ({
    paddingTop: top,
    paddingBottom: bottom + space.control,
  }),
  middle: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    justifyContent: "center",
  },
  intro: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: space.control,
    paddingBlock: space.empty,
  },
  mark: { paddingBottom: space.gutter },
  centered: { margin: 0, textAlign: "center" },
  actions: {
    display: "flex",
    flexDirection: "column",
    gap: space.control,
    width: "100%",
    maxWidth: sizes.actionColumn,
    alignSelf: "center",
  },
  notice: { margin: 0, paddingBottom: space.control, textAlign: "center" },
});
