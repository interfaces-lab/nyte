import type { ReactNode } from "react";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { BottomFade } from "../ui/bottom-fade.tsx";
import { Button } from "../ui/button.tsx";
import { Inset, ReadingColumn, useScrollLayout } from "../ui/layout.tsx";
import { rowHeights } from "../ui/row.tsx";
import { space } from "../ui/theme.ts";
import type { InboxActions } from "./inbox-actions.ts";
import { inboxItems } from "./inbox-data.ts";
import type { Inbox } from "./inbox-data.ts";
import { InboxEmpty } from "./inbox-empty.tsx";
import { SectionCount, SectionHeader, SectionName } from "./section-header.tsx";
import { useSessionActions } from "./session-actions.ts";
import { SessionRow } from "./session-row.tsx";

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
  const { content, paging, filter } = inbox;
  const sessionActions = useSessionActions(inbox.status);

  return (
    <ReadingColumn>
      <AnimatedLegendList
        key={JSON.stringify([filter.show, filter.project])}
        data={inboxItems(inbox)}
        keyExtractor={(item) => item.key}
        getItemType={(item) => item.kind}
        estimatedItemSize={rowHeights.single}
        recycleItems
        showImmediately
        renderItem={({ item, index }) =>
          item.kind === "section" ? (
            <SectionHeader
              first={index === 0}
              name={<SectionName>{item.title}</SectionName>}
              count={<SectionCount>{item.count}</SectionCount>}
            />
          ) : (
            <SessionRow
              row={item.row}
              mark={inbox.marks(item.row)}
              actions={sessionActions}
              now={inbox.now}
              staleSince={inbox.staleSince}
              project={
                filter.search || filter.show === "archived" ? inbox.rowFolder(item.row) : undefined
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
        alwaysBounceVertical={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      />
      {scrollLayout.insets.dock === 0 ? <BottomFade /> : null}
    </ReadingColumn>
  );
}

const layout = { fill: { flex: 1 } } as const;
