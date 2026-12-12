import type { ReactNode } from "react";
import { Pressable } from "react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import type { SFSymbol } from "expo-symbols";
import { css, html } from "react-strict-dom";
import { BottomFade } from "../ui/bottom-fade.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { Inset, ReadingColumn, useScrollLayout } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { Disclosure, rowHeights } from "../ui/row.tsx";
import {
  iconSizes,
  radii,
  sizes,
  space,
  textStyles,
  textTones,
  tokens,
  useTheme,
} from "../ui/theme.ts";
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
            <Inset>
              <html.div style={[styles.header, index !== 0 && styles.nextSection]}>
                <html.h2 style={[textStyles.rowTitle, styles.headerName]}>{item.title}</html.h2>
                <html.span style={textStyles.sectionLabel}>{String(item.count)}</html.span>
              </html.div>
            </Inset>
          ) : (
            <SessionRow
              session={item.session}
              actions={sessionActions}
              now={inbox.now}
              staleSince={inbox.staleSince}
              project={filter.search ? inbox.nameProject(item.session.workspace) : undefined}
              last={item.last}
            />
          )
        }
        ListHeaderComponent={header === undefined ? undefined : <>{header}</>}
        ListEmptyComponent={
          content.kind === "rows" ? undefined : <InboxEmpty content={content} actions={actions} />
        }
        ListFooterComponent={
          content.kind === "rows" ? (
            <Inset>
              <html.div style={styles.utilities}>
                {paging === "complete" ? null : (
                  <UtilityRow
                    label={paging === "loading" ? "Loading more chats" : "Show more"}
                    icon="ellipsis.circle"
                    busy={paging === "loading"}
                    onPress={inbox.showMore}
                  />
                )}
                {filter.show === "all" ? (
                  <UtilityRow
                    label="Archived"
                    icon="archivebox"
                    disclosure
                    onPress={() => actions.show("archived")}
                  />
                ) : null}
              </html.div>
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

function UtilityRow({
  label,
  icon,
  busy,
  disclosure,
  onPress,
}: {
  label: string;
  icon: SFSymbol;
  busy?: boolean;
  disclosure?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
    >
      {({ pressed }) => (
        <html.div style={[styles.utility, pressed && styles.utilityPressed]}>
          <html.div style={styles.utilityGlyph} aria-hidden>
            {busy ? (
              <Loader size={iconSizes.row} color={theme.secondaryLabel} />
            ) : (
              <Glyph name={icon} size="row" />
            )}
          </html.div>
          <html.span style={[textStyles.rowLabel, textTones.secondaryLabel, styles.utilityLabel]}>
            {label}
          </html.span>
          <html.div style={styles.utilityGlyph} aria-hidden>
            {disclosure ? <Disclosure /> : null}
          </html.div>
        </html.div>
      )}
    </Pressable>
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
  utilities: { display: "flex", flexDirection: "column", paddingTop: space.slot },
  utility: {
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    minHeight: sizes.target,
    paddingBlock: space.control,
    paddingInline: space.gutter,
    borderRadius: radii.code,
  },
  utilityGlyph: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: sizes.glyphSlot,
    flexShrink: 0,
  },
  utilityLabel: { flexGrow: 1, flexShrink: 1, minWidth: 0, lineClamp: 2, textAlign: "start" },
  utilityPressed: { backgroundColor: tokens.translucentCard },
});
