import { ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { Button } from "../ui/button.tsx";
import { Gutter } from "../ui/layout.tsx";
import { space, textStyles, textTones, tokens } from "../ui/theme.ts";
import { PAIR_COPY } from "./connect-copy.ts";
import { AppMark } from "./nyte-mark.tsx";

export function ConnectWelcome({
  notice,
  onScan,
  onManual,
}: {
  notice: string | undefined;
  onScan: () => void;
  onManual: () => void;
}) {
  const insets = useSafeAreaInsets();

  return (
    <ScrollView contentInsetAdjustmentBehavior="never" contentContainerStyle={scrollContent}>
      <html.div style={[styles.page, styles.safeArea(insets.top, insets.bottom)]}>
        <Pairing notice={notice} onScan={onScan} onManual={onManual} />
      </html.div>
    </ScrollView>
  );
}

function Pairing({
  notice,
  onScan,
  onManual,
}: {
  notice: string | undefined;
  onScan: () => void;
  onManual: () => void;
}) {
  return (
    <>
      <html.div style={styles.middle}>
        <Gutter start="answer" end="answer">
          <html.div style={styles.intro}>
            <html.div style={styles.mark}>
              <AppMark />
            </html.div>
            <html.h1 style={[textStyles.title, styles.centered]}>{PAIR_COPY.title}</html.h1>
            <html.p style={[textStyles.content, textTones.secondary, styles.centered]}>
              {PAIR_COPY.body}
            </html.p>
          </html.div>
        </Gutter>
      </html.div>
      <Gutter start="inset" end="inset">
        <html.div style={styles.actions}>
          {notice === undefined ? null : (
            <html.p role="alert" style={[textStyles.content, textTones.secondary, styles.notice]}>
              {notice}
            </html.p>
          )}
          <Button label="Scan Pairing Code" onPress={onScan} />
          <Button label="Connect Manually" variant="secondary" onPress={onManual} />
        </html.div>
      </Gutter>
    </>
  );
}

const scrollContent = { flexGrow: 1 } as const;

const styles = css.create({
  page: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    backgroundColor: tokens.paper,
  },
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
  actions: { display: "flex", flexDirection: "column", gap: space.control },
  notice: { margin: 0, paddingBottom: space.control, textAlign: "center" },
});
