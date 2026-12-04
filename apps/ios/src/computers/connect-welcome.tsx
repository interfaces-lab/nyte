import { ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { Button } from "../ui/button.tsx";
import { Inset } from "../ui/layout.tsx";
import { tokens, space, textStyles, textTones } from "../ui/theme.ts";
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
        <Inset start="screen" end="screen">
          <html.div style={styles.intro}>
            <html.div style={styles.mark}>
              <AppMark />
            </html.div>
            <html.h1 style={[textStyles.title, styles.centered]}>{PAIR_COPY.title}</html.h1>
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
          <Button label="Scan Pairing Code" onPress={onScan} />
          <Button label="Connect Manually" variant="secondary" onPress={onManual} />
        </html.div>
      </Inset>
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
