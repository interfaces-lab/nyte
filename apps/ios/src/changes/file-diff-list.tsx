import { useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { RefreshControl, SectionList } from "react-native";
import { css, html } from "react-strict-dom";
import Svg, { Path } from "react-native-svg";
import { Button } from "../ui/button.tsx";
import { Inset } from "../ui/layout.tsx";
import { radii, space, tokens, useTheme } from "../ui/theme.ts";
import { DiffLineView } from "./diff-line.tsx";
import type { DiffLine } from "@nyte-ai/sdk/view";
import type { FileGroup } from "./diff-lines.ts";
import { FileRow } from "./file-row.tsx";
import { fileSections } from "./file-sections.ts";
import type { FileSection, FileView } from "./file-sections.ts";
import { Text } from "@nyte-ai/ui/text";

const CORNER = radii.groupedCard;

const CORNER_PATHS = {
  start: `M0 0A${String(CORNER)} ${String(CORNER)} 0 0 0 ${String(CORNER)} ${String(CORNER)}H0Z`,
  end: `M${String(CORNER)} 0A${String(CORNER)} ${String(CORNER)} 0 0 1 0 ${String(CORNER)}H${String(CORNER)}Z`,
} as const;

export function FileDiffList({
  header,
  groups,
  initialPath,
  refresh,
}: {
  header: ReactElement;
  groups: readonly FileGroup[];
  initialPath: string | undefined;
  refresh: () => Promise<unknown>;
}) {
  const theme = useTheme();
  const list = useRef<SectionList<DiffLine, FileSection>>(null);
  const scrolled = useRef(false);
  const [views, setViews] = useState<ReadonlyMap<string, FileView>>(new Map());
  const [pulling, setPulling] = useState(false);
  const grouped = groups.some((group) => group.title !== undefined);
  const sections = fileSections({ groups, views, initialPath });
  const target = sections.findIndex((section) => section.file.path === initialPath);
  const setView = (key: string, view: FileView) =>
    setViews((current) => new Map(current).set(key, view));

  const scrollToTarget = () => {
    if (scrolled.current || target < 0) return;
    scrolled.current = true;
    list.current?.scrollToLocation({ sectionIndex: target, itemIndex: 0, viewPosition: 0 });
  };

  return (
    <SectionList<DiffLine, FileSection>
      ref={list}
      style={{ backgroundColor: theme.groupedPage }}
      sections={sections}
      contentInsetAdjustmentBehavior="automatic"
      ListHeaderComponent={header}
      keyExtractor={(line, index) => `${String(index)}-${line.kind}`}
      stickySectionHeadersEnabled={!grouped}
      onContentSizeChange={scrollToTarget}
      onScrollToIndexFailed={(failed) => {
        scrolled.current = false;
        list.current
          ?.getScrollResponder()
          ?.scrollTo({ y: failed.averageItemLength * failed.index, animated: false });
      }}
      refreshControl={
        <RefreshControl
          tintColor={theme.secondaryLabel}
          refreshing={pulling}
          onRefresh={() => {
            setPulling(true);
            void refresh().finally(() => setPulling(false));
          }}
        />
      }
      renderSectionHeader={({ section }) => {
        const bare = section.data.length === 0;

        return (
          <html.div style={!grouped && styles.sticky}>
            {section.heading === undefined ? null : (
              <GroupHeading title={section.heading.title} count={section.heading.count} />
            )}
            <CardSlice opens={section.opensCard} closes={section.closesCard && bare}>
              <FileRow
                file={section.file}
                expanded={section.view === undefined ? undefined : section.view !== "closed"}
                separator={bare && !section.closesCard}
                onToggle={() => setView(section.key, section.view === "closed" ? "head" : "closed")}
              />
            </CardSlice>
          </html.div>
        );
      }}
      renderSectionFooter={({ section }) => (
        <SectionEnd section={section} onShowMore={() => setView(section.key, "whole")} />
      )}
      renderItem={({ item }) => (
        <CardSlice>
          <DiffLineView line={item} />
        </CardSlice>
      )}
    />
  );
}

function CardSlice({
  opens,
  closes,
  children,
}: {
  opens?: boolean;
  closes?: boolean;
  children: ReactNode;
}) {
  return (
    <Inset>
      <html.div style={[styles.slice, opens && styles.opens, closes && styles.closes]}>
        {children}
      </html.div>
    </Inset>
  );
}

function SectionEnd({ section, onShowMore }: { section: FileSection; onShowMore: () => void }) {
  const theme = useTheme();
  const more = section.hidden > 0;

  if (!more && !section.closesCard) return null;

  return (
    <Inset>
      {more ? (
        <html.div style={[styles.slice, styles.more, section.closesCard && styles.closes]}>
          <html.div>
            <Button
              variant="outline"
              size="lg"
              onClick={onShowMore}
            >{`Show ${String(section.hidden)} more ${section.hidden === 1 ? "line" : "lines"}`}</Button>
          </html.div>
        </html.div>
      ) : null}
      {section.closesCard ? (
        <html.div style={styles.gap}>
          {more || section.data.length === 0
            ? null
            : (["start", "end"] as const).map((side) => (
                <html.div key={side} style={[styles.corner, styles[side]]}>
                  <Svg width={CORNER} height={CORNER} accessible={false}>
                    <Path d={CORNER_PATHS[side]} fill={theme.groupedPage} />
                  </Svg>
                </html.div>
              ))}
        </html.div>
      ) : null}
    </Inset>
  );
}

function GroupHeading({ title, count }: { title: string; count: number }) {
  return (
    <Inset>
      <html.div style={styles.heading}>
        <Text size="base" tone="secondary" tabular>
          {title}
        </Text>
        <Text size="base" tone="secondary" tabular>
          {String(count)}
        </Text>
      </html.div>
    </Inset>
  );
}

const styles = css.create({
  sticky: { backgroundColor: tokens.groupedPage },
  slice: { backgroundColor: tokens.groupedCard, overflow: "hidden" },
  opens: {
    borderTopLeftRadius: radii.groupedCard,
    borderTopRightRadius: radii.groupedCard,
    borderCurve: "continuous",
  },
  closes: {
    borderBottomLeftRadius: radii.groupedCard,
    borderBottomRightRadius: radii.groupedCard,
    borderCurve: "continuous",
  },
  more: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    paddingBlock: space.slot,
    paddingInline: space.gutter,
  },
  gap: { position: "relative", height: space.slot },
  corner: { position: "absolute", top: -CORNER, width: CORNER, height: CORNER },
  start: { insetInlineStart: 0 },
  end: { insetInlineEnd: 0 },
  heading: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBlock: space.control,
    paddingInline: space.gutter,
  },
});
