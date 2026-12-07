import { View } from "react-native";
import { css, html } from "react-strict-dom";
import { Card } from "../ui/card.tsx";
import { Inset } from "../ui/layout.tsx";
import { Row } from "../ui/row.tsx";
import { Skeleton } from "../ui/skeleton.tsx";
import { iconSizes, radii, sizes, space } from "../ui/theme.ts";

const LINE = 12;

const SMALL_LINE = 10;

const SECTION_LABEL = 64;

const SECTIONS = [
  [62, 48, 70],
  [56, 42],
  [66, 52],
];

const SUBTITLES = [42, 56, 34];

/** The Inbox's placeholder workspace cards while the first page of chats loads. */
export function SessionRowsSkeleton() {
  return (
    <>
      {SECTIONS.map((section, sectionIndex) => (
        <html.div key={sectionIndex} style={[styles.section, sectionIndex === 0 && styles.first]}>
          <Inset>
            <html.div style={styles.body}>
              <html.div style={styles.header}>
                <Skeleton
                  width={iconSizes.section}
                  height={iconSizes.section}
                  radius={space.tight}
                />
                <Skeleton width={SECTION_LABEL} height={SMALL_LINE} />
              </html.div>
              <Card>
                {section.map((width, index) => (
                  <Row
                    key={index}
                    height="chat"
                    separator={index !== section.length - 1}
                    leading={
                      <Skeleton
                        width={sizes.glyphSlot}
                        height={sizes.glyphSlot}
                        radius={radii.tile}
                      />
                    }
                    title={
                      <View style={lines.stack}>
                        <Skeleton width={`${String(width)}%`} height={LINE} />
                        <Skeleton
                          width={`${String(SUBTITLES[index] ?? 42)}%`}
                          height={SMALL_LINE}
                        />
                      </View>
                    }
                  />
                ))}
              </Card>
            </html.div>
          </Inset>
        </html.div>
      ))}
    </>
  );
}

const lines = {
  stack: { gap: space.control },
} as const;

const styles = css.create({
  section: { paddingTop: space.turn },
  first: { paddingTop: space.control },
  body: { display: "flex", flexDirection: "column", gap: space.glyphLabel },
  header: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.glyphLabel,
    paddingInline: space.tight,
  },
});
