import { View } from "react-native";
import { css, html } from "react-strict-dom";
import { Inset } from "../ui/layout.tsx";
import { Row } from "../ui/row.tsx";
import { Skeleton } from "../ui/skeleton.tsx";
import { space, iconSizes } from "../ui/theme.ts";

const LINE = 12;

const SMALL_LINE = 10;

const SECTION_TOP = 18;

const SECTION_LABEL = 64;

const GLYPH_RADIUS = 6;

const SECTIONS = [
  [62, 48, 70],
  [56, 42],
  [66, 52],
];

const SUBTITLES = [42, 56, 34];

/** The Inbox's placeholder sections while the first page of chats loads. */
export function SessionRowsSkeleton() {
  return (
    <>
      {SECTIONS.map((section, sectionIndex) => (
        <html.div key={sectionIndex} style={styles.section}>
          <html.div style={styles.sectionHeader}>
            <Inset start="sheet" end="sheet">
              <Skeleton width={SECTION_LABEL} height={SMALL_LINE} />
            </Inset>
          </html.div>
          {section.map((width, index) => (
            <Row
              key={index}
              height="tall"
              separator={index !== section.length - 1}
              leading={
                <Skeleton width={iconSizes.row} height={iconSizes.row} radius={GLYPH_RADIUS} />
              }
              title={
                <View style={lines.stack}>
                  <Skeleton width={`${String(width)}%`} height={LINE} />
                  <Skeleton width={`${String(SUBTITLES[index] ?? 42)}%`} height={SMALL_LINE} />
                </View>
              }
            />
          ))}
        </html.div>
      ))}
    </>
  );
}

const lines = {
  stack: { gap: space.control },
} as const;

const styles = css.create({
  section: { display: "flex", flexDirection: "column" },
  sectionHeader: { paddingTop: SECTION_TOP, paddingBottom: space.control },
});
