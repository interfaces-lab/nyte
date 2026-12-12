import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { RefreshControl, SectionList } from "react-native";
import { css, html } from "react-strict-dom";
import { Button } from "../ui/button.tsx";
import { Inset } from "../ui/layout.tsx";
import { space, textStyles, tokens, useTheme } from "../ui/theme.ts";
import { DiffLineView } from "./diff-line.tsx";
import { diffLines } from "@nyte-ai/sdk/view";
import type { DiffLine } from "@nyte-ai/sdk/view";
import type { FileChange, FileGroup } from "./diff-lines.ts";
import { FileRow } from "./file-row.tsx";

const LINE_LIMIT = 400;

const OPEN_FILES = 3;

type FileView = "closed" | "head" | "whole";

interface FileSection {
  readonly key: string;
  readonly file: FileChange;
  readonly heading: { readonly title: string; readonly count: number } | undefined;
  readonly last: boolean;
  readonly view: FileView | undefined;
  readonly data: readonly DiffLine[];
}

/**
 * Changed files, each a row whose diff opens beneath it. `initialPath` starts open and scrolled
 * to. Rows stick to the top while their diff scrolls, unless the files are grouped.
 */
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
  const fileCount = groups.reduce((count, group) => count + group.files.length, 0);

  const viewFor = (file: FileChange): FileView | undefined => {
    if (file.hunks.length === 0) return undefined;

    return (
      views.get(file.key) ??
      (fileCount > OPEN_FILES && file.path !== initialPath ? "closed" : "head")
    );
  };

  const sections = groups.flatMap((group) =>
    group.files.map((file, index): FileSection => {
      const view = viewFor(file);

      return {
        key: file.key,
        file,
        heading:
          group.title === undefined || index > 0
            ? undefined
            : { title: group.title, count: group.files.length },
        last: index === group.files.length - 1,
        view,
        data: shownLines(file, view),
      };
    }),
  );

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
      renderSectionHeader={({ section }) => (
        <html.div style={!grouped && styles.sticky}>
          {section.heading === undefined ? null : (
            <GroupHeading title={section.heading.title} count={section.heading.count} />
          )}
          <FileRow
            file={section.file}
            expanded={section.view === undefined ? undefined : section.view !== "closed"}
            separator={!(section.last && section.data.length === 0)}
            onToggle={() => setView(section.key, section.view === "closed" ? "head" : "closed")}
          />
        </html.div>
      )}
      renderSectionFooter={({ section }) => (
        <ShowMore
          hidden={section.view === "head" ? section.file.lineCount - LINE_LIMIT : 0}
          onPress={() => setView(section.key, "whole")}
        />
      )}
      renderItem={({ item }) => <DiffLineView line={item} />}
    />
  );
}

function shownLines(file: FileChange, view: FileView | undefined): readonly DiffLine[] {
  if (view === undefined || view === "closed") return [];

  return diffLines(file.hunks, view === "head" ? LINE_LIMIT : Number.POSITIVE_INFINITY);
}

function GroupHeading({ title, count }: { title: string; count: number }) {
  return (
    <Inset>
      <html.div style={styles.heading}>
        <html.span style={textStyles.meta}>{title}</html.span>
        <html.span style={textStyles.meta}>{String(count)}</html.span>
      </html.div>
    </Inset>
  );
}

function ShowMore({ hidden, onPress }: { hidden: number; onPress: () => void }) {
  if (hidden <= 0) return null;

  return (
    <Inset align="center">
      <html.div style={styles.more}>
        <Button
          label={`Show ${String(hidden)} more ${hidden === 1 ? "line" : "lines"}`}
          variant="secondary"
          size="regular"
          onPress={onPress}
        />
      </html.div>
    </Inset>
  );
}

const styles = css.create({
  sticky: { backgroundColor: tokens.paper },
  heading: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: space.slot,
    paddingBottom: space.tight,
  },
  more: { paddingBlock: space.control },
});
