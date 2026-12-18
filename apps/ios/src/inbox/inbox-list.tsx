import type { ReactNode } from "react";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { css, html } from "react-strict-dom";
import { BottomFade } from "../ui/bottom-fade.tsx";
import { Button } from "../ui/button.tsx";
import { Inset, ReadingColumn, useScrollLayout } from "../ui/layout.tsx";
import { rowHeights } from "../ui/row.tsx";
import { space, textStyles } from "../ui/theme.ts";
import type { InboxActions } from "./inbox-actions.ts";
import { inboxItems } from "./inbox-data.ts";
import type { Inbox } from "./inbox-data.ts";
import { InboxEmpty } from "./inbox-empty.tsx";
import { useCommandPull } from "./command-pull-view.tsx";
import { useSessionActions } from "./session-actions.ts";
import { SessionRow } from "./session-row.tsx";

/** Headers and sessions each get their own virtualized row. A folder filter never regroups work. */
export function InboxList({
  inbox,
  actions,
  header,
}: {
  inbox: Inbox;
  actions: InboxActions;
  header?: ReactNode;
}) {
  const scrollLayout = useScrollLayout({
    header: "automatic",
    extraTop: space.slot,
    extraBottom: space.turn,
  });
  const scroll = useCommandPull(actions.openPalette, scrollLayout.insets.top);
  const { content, paging, filter } = inbox;
  const sessionActions = useSessionActions(inbox.status);

  return (
    <ReadingColumn>
      <AnimatedLegendList
        key={JSON.stringify([filter.show, filter.project])}
        data={inboxItems(inbox)}
        keyExtractor={(item) => item.key}
        getItemType={(item) => item.kind}
        estimatedItemSize={rowHeights.chat}
        renderItem={({ item, index }) =>
          item.kind === "section" ? (
            <Inset start="composer" end="composer">
              <html.div style={[styles.header, index !== 0 && styles.nextSection]}>
                <html.h2 style={[textStyles.rowTitle, styles.headerName]}>{item.title}</html.h2>
                <html.span style={textStyles.sectionLabel}>{String(item.count)}</html.span>
              </html.div>
            </Inset>
          ) : (
            <SessionRow
              row={item.row}
              mark={inbox.marks(item.row)}
              actions={sessionActions}
              now={inbox.now}
              staleSince={inbox.staleSince}
              project={
                filter.search || filter.show === "archived" ? inbox.folderName(item.row) : undefined
              }
              last={item.last}
            />
          )
        }
        ListHeaderComponent={header === undefined ? undefined : <>{header}</>}
        ListEmptyComponent={
          content.kind === "rows" ? undefined : <InboxEmpty content={content} actions={actions} />
        }
        ListFooterComponent={
          content.kind === "rows" && paging !== "complete" ? (
            <Inset start="composer" end="composer">
              <Button
                variant="ghost"
                size="xl"
                loading={paging === "loading"}
                onClick={inbox.showMore}
              >
                {paging === "loading"
                  ? "Loading more chats"
                  : paging === "retry"
                    ? "Try again"
                    : "Show more"}
              </Button>
            </Inset>
          ) : undefined
        }
        style={layout.fill}
        contentContainerStyle={scrollLayout.contentContainerStyle}
        contentInsetAdjustmentBehavior={scrollLayout.contentInsetAdjustmentBehavior}
        automaticallyAdjustsScrollIndicatorInsets={
          scrollLayout.automaticallyAdjustsScrollIndicatorInsets
        }
        scrollIndicatorInsets={scrollLayout.scrollIndicatorInsets}
        alwaysBounceVertical
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        scrollEventThrottle={16}
        onScroll={scroll}
      />
      {scrollLayout.insets.dock === 0 ? <BottomFade /> : null}
    </ReadingColumn>
  );
}

const layout = { fill: { flex: 1 } } as const;

const styles = css.create({
  header: {
    display: "flex",
    flexDirection: "row",
    alignItems: "baseline",
    gap: space.control,
    paddingBlock: space.control,
  },
  nextSection: { paddingTop: space.turn },
  headerName: { margin: 0, flexShrink: 1, minWidth: 0, textAlign: "start" },
});
