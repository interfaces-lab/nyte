import { router } from "expo-router";
import { ScrollView, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { GlassButton } from "../ui/glass-button.tsx";
import { Inset } from "../ui/layout.tsx";
import { sizes, space, textStyles, textTones, useTheme } from "../ui/theme.ts";
import { PAIR_COPY } from "./connect-copy.ts";
import { useActiveHost } from "./host-context.tsx";
import { NyteMark } from "./nyte-mark.tsx";

const MARK_SIZE = 64;

export function WelcomeScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const active = useActiveHost();
  const notice = active.kind === "pairing" ? active.notice : undefined;

  return (
    <ScrollView
      style={{ backgroundColor: theme.groupedPage }}
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={scrollContent}
    >
      <html.div style={[styles.page(height), styles.safeArea(insets.top, insets.bottom)]}>
        <html.div style={styles.middle}>
          <Inset>
            <html.div style={styles.intro}>
              <html.div style={styles.mark}>
                <NyteMark size={MARK_SIZE} />
              </html.div>
              <html.p role="heading" style={[textStyles.screenTitle, styles.centered]}>
                {PAIR_COPY.title}
              </html.p>
              <html.p style={[textStyles.body, textTones.secondaryLabel, styles.centered]}>
                {PAIR_COPY.body}
              </html.p>
            </html.div>
          </Inset>
        </html.div>
        <Inset>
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
  }),
  safeArea: (top: number, bottom: number) => ({
    paddingTop: top,
    paddingBottom: bottom + space.gutter,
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
    gap: space.slot,
    paddingBlock: space.empty,
    paddingInline: space.gutter,
  },
  mark: { paddingBottom: space.slot },
  centered: { margin: 0, textAlign: "center" },
  actions: {
    display: "flex",
    flexDirection: "column",
    gap: space.slot,
    width: "100%",
    maxWidth: sizes.actionColumn,
    alignSelf: "center",
  },
  notice: {
    margin: 0,
    paddingInline: space.gutter,
    paddingBottom: space.tight,
    textAlign: "center",
  },
});
