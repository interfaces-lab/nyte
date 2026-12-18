import { View } from "react-native";
import { css, html } from "react-strict-dom";
import { Inset } from "../ui/layout.tsx";
import { Row } from "../ui/row.tsx";
import { Skeleton } from "../ui/skeleton.tsx";
import { radii, sizes, space, typeScale } from "../ui/theme.ts";

const LINE = 12;

const SMALL_LINE = 10;

const SECTION_LABEL = 64;

const SECTIONS = [
  [62, 48, 70],
  [56, 42],
  [66, 52],
];

const SUBTITLES = [42, 56, 34];

/** Loading rows use the list’s title, glyph and separator columns. */
export function SessionRowsSkeleton() {
  return (
    <>
      {SECTIONS.map((section, sectionIndex) => (
        // oxlint-disable-next-line react/no-array-index-key -- the placeholder's sections are a fixed shape
        <html.div key={sectionIndex} style={[styles.section, sectionIndex === 0 && styles.first]}>
          <Inset start="composer" end="composer">
            <html.div style={styles.header}>
              <Skeleton width={SECTION_LABEL} height={LINE} />
            </html.div>
          </Inset>
          {section.map((width, index) => (
            <Row
              // oxlint-disable-next-line react/no-array-index-key -- the placeholder's rows are a fixed shape
              key={index}
              height="chat"
              inset="composer"
              separator={index !== section.length - 1}
              leading={
                <Skeleton width={sizes.glyphSlot} height={sizes.glyphSlot} radius={radii.tile} />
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
  section: { paddingTop: space.gutter },
  first: { paddingTop: 0 },
  header: {
    display: "flex",
    justifyContent: "center",
    minHeight: typeScale.rowTitle.lineHeight + space.control * 2,
  },
});
