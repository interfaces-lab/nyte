import { useRef } from "react";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { css, html } from "react-strict-dom";
import { Card } from "../ui/card.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { haptic } from "../ui/haptics.ts";
import { Inset, ReadingColumn, useScrollLayout } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { rowHeights } from "../ui/row.tsx";
import { runStateSymbols } from "../ui/run-state.ts";
import {
  iconSizes,
  providerTile,
  sizes,
  space,
  textStyles,
  textTones,
  tokens,
  useTheme,
} from "../ui/theme.ts";
import { CardSlice } from "./card-slice.tsx";
import { byAttention, chatFolder, folderGroups, inboxItems, PINNED_KEY } from "./folder-groups.ts";
import type { FolderGroup, InboxItem } from "./folder-groups.ts";
import { FolderHeader, ListTitle, NeedHeader } from "./folder-header.tsx";
import { GroupedEdge } from "./grouped-edge.tsx";
import type { InboxActions } from "./inbox-actions.ts";
import type { Inbox, Paging } from "./inbox-data.ts";
import { InboxEmpty } from "./inbox-empty.tsx";
import { chatNeed, NEED_TITLES } from "./needs.ts";
import type { NeedItem } from "./needs.ts";
import { PullSearchField, usePullSearch } from "./pull-search.tsx";
import type { HomeListControls } from "./pull-search.tsx";
import { useSessionActions } from "./session-actions.ts";
import { SessionRow, sessionRowHeight } from "./session-row.tsx";
import { sessionDetail } from "./sessions.ts";
import { useNeeds } from "./use-needs.ts";

const CHATS = "Chats";

const SESSION_TEXT_START = space.gutter + providerTile.list.size + space.slot;

/** Shows chats by folder or need, with pull-to-search on the home screen. */
export function InboxList({
  inbox,
  actions,
  header,
  folds,
  grouping = "folders",
  home,
}: {
  inbox: Inbox;
  actions: InboxActions;
  header?: ReactNode;
  folds?: { readonly folded: ReadonlySet<string>; readonly toggle: (key: string) => void };
  grouping?: "folders" | "chats";
  home?: HomeListControls | undefined;
}) {
  const scrollLayout = useScrollLayout({ extraBottom: space.turn });
  const pull = usePullSearch(home);
  const { content, paging, filter, marks } = inbox;
  const sessionActions = useSessionActions(inbox.status);
  const lost =
    inbox.staleSince === undefined ? undefined : { since: inbox.staleSince, now: inbox.now };
  const list = useRef<LegendListRef>(null);
  const needs = useNeeds(inbox);
  const byNeed = grouping === "folders" && filter.show === "active";
  const groups: readonly FolderGroup[] =
    content.kind !== "rows" || byNeed
      ? []
      : grouping === "folders"
        ? folderGroups(content.rows, inbox.named, marks)
        : [
            {
              key: CHATS,
              workspace: filter.project,
              name: CHATS,
              rows: byAttention(content.rows, marks),
            },
          ];
  const items: readonly (InboxItem | NeedItem)[] = byNeed
    ? needs.items
    : inboxItems(groups, folds?.folded);

  return (
    <ReadingColumn>
      <AnimatedLegendList
        ref={list}
        key={JSON.stringify([filter.show, filter.project])}
        onReady={home?.bar.reset}
        data={items}
        keyExtractor={(item) => item.key}
        getItemType={(item) => item.kind}
        estimatedItemSize={sessionRowHeight}
        recycleItems
        showImmediately
        renderItem={({ item }) => {
          if (item.kind === "session") {
            const mark = marks(item.row);
            const under = "under" in item ? item.under : undefined;

            return (
              <CardSlice first={item.first} last={item.last}>
                <SessionRow
                  row={item.row}
                  mark={mark}
                  detail={sessionDetail(item.row, mark, {
                    ask: inbox.ask(item.row),
                    rows: inbox.listed,
                    lost,
                  })}
                  actions={sessionActions}
                  now={inbox.now}
                  stale={lost !== undefined}
                  last={item.last}
                  listing={
                    under === undefined && !(grouping === "folders" && item.row.pinned)
                      ? undefined
                      : {
                          folder:
                            filter.project === undefined
                              ? chatFolder(item.row, inbox.named)?.name
                              : undefined,
                          settled: under === "finished" && chatNeed(item.row, mark) === under,
                        }
                  }
                />
              </CardSlice>
            );
          }

          if (item.kind === "need") {
            return (
              <NeedHeader name={NEED_TITLES[item.need]} count={item.count} first={item.first} />
            );
          }

          if (item.kind === "unfold") {
            return (
              <CardSlice first={false} last>
                <Unfold
                  hidden={item.hidden}
                  section={NEED_TITLES[item.need]}
                  onPress={() => needs.unfold(item.need)}
                />
              </CardSlice>
            );
          }

          if (grouping === "chats") return <ListTitle>{item.group.name}</ListTitle>;
          const { key, name, workspace } = item.group;

          return (
            <FolderHeader
              name={name}
              first={item.first}
              add={
                folds === undefined || key === PINNED_KEY
                  ? undefined
                  : {
                      label: workspace === undefined ? "New chat" : `New chat in ${name}`,
                      disabled: !actions.canStartAgent(workspace),
                      start: () => actions.startAgent(workspace),
                    }
              }
              fold={
                folds === undefined
                  ? undefined
                  : { open: !item.folded, toggle: () => folds.toggle(key) }
              }
            />
          );
        }}
        ListHeaderComponent={header === undefined ? undefined : <>{header}</>}
        ListEmptyComponent={
          content.kind === "rows" ? undefined : (
            <InboxEmpty content={content} actions={actions} tinted={filter.show === "archived"} />
          )
        }
        ListFooterComponent={
          content.kind === "rows" && paging !== "complete" ? (
            <ShowMore
              paging={paging}
              more={byNeed ? "Check older chats" : "Show more"}
              onPress={inbox.showMore}
            />
          ) : undefined
        }
        style={layout.fill}
        contentContainerStyle={scrollLayout.contentContainerStyle}
        maintainVisibleContentPosition={false}
        contentInsetAdjustmentBehavior={scrollLayout.contentInsetAdjustmentBehavior}
        automaticallyAdjustsScrollIndicatorInsets={
          scrollLayout.automaticallyAdjustsScrollIndicatorInsets
        }
        scrollIndicatorInsets={scrollLayout.scrollIndicatorInsets}
        alwaysBounceVertical={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        {...pull?.scroll}
      />
      {byNeed && needs.newlyNeeding > 0 ? (
        <View
          pointerEvents="box-none"
          style={[layout.pill, { top: scrollLayout.insets.top + space.tight }]}
        >
          <GlassButton
            label={`${String(needs.newlyNeeding)} more ${needs.newlyNeeding === 1 ? "needs" : "need"} you`}
            systemImage={runStateSymbols.needsYou}
            onPress={() => {
              haptic("selection");
              needs.sort();
              void list.current?.scrollToOffset({ offset: 0, animated: true });
            }}
          />
        </View>
      ) : null}
      {pull === undefined ? null : (
        <PullSearchField pull={pull.pull} top={scrollLayout.insets.top} />
      )}
      {scrollLayout.insets.dock === 0 ? <GroupedEdge /> : null}
    </ReadingColumn>
  );
}

function Unfold({
  hidden,
  section,
  onPress,
}: {
  hidden: number;
  section: string;
  onPress: () => void;
}) {
  const label = `Show ${String(hidden)} more`;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${section}`}
      onPress={onPress}
    >
      {({ pressed }) => (
        <html.div style={[styles.unfold, pressed && styles.pressed]}>
          <html.span style={[textStyles.listTitle, textTones.link]}>{label}</html.span>
        </html.div>
      )}
    </Pressable>
  );
}

function ShowMore({
  paging,
  more,
  onPress,
}: {
  paging: Exclude<Paging, "complete">;
  more: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  const loading = paging === "loading";
  const label = loading ? "Loading more chats" : paging === "retry" ? "Try again" : more;

  return (
    <Inset>
      <html.div style={styles.more}>
        <Card inset="none">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled: loading, busy: loading }}
            disabled={loading}
            onPress={onPress}
          >
            {({ pressed }) => (
              <html.div style={[styles.moreRow, pressed && styles.pressed]}>
                <html.span
                  style={[
                    textStyles.rowLabel,
                    loading ? textTones.secondaryLabel : textTones.link,
                    styles.moreLabel,
                  ]}
                >
                  {label}
                </html.span>
                {loading ? <Loader size={iconSizes.status} color={theme.secondaryLabel} /> : null}
              </html.div>
            )}
          </Pressable>
        </Card>
      </html.div>
    </Inset>
  );
}

const layout = StyleSheet.create({
  fill: { flex: 1 },
  pill: { position: "absolute", right: space.gutter },
});

const styles = css.create({
  more: { display: "flex", flexDirection: "column", paddingTop: space.gutter },
  moreRow: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    minHeight: rowHeights.single,
    paddingBlock: space.control,
    paddingInline: space.gutter,
  },
  unfold: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    minHeight: sizes.target,
    paddingInlineStart: SESSION_TEXT_START,
    paddingInlineEnd: space.gutter,
  },
  moreLabel: { flexGrow: 1, flexShrink: 1, textAlign: "start" },
  pressed: { backgroundColor: tokens.translucentCard },
});
