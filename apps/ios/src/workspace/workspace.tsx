import { cloneElement, isValidElement } from "react";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { Dimensions, StyleSheet, View, useWindowDimensions } from "react-native";
import { isActionHandled } from "expo-router";
import type { Stack } from "expo-router/stack";
import { PaneWidth, ViewportBottomOffset } from "../ui/layout.tsx";
import { sizes, useTheme } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { PaneContext } from "./pane.ts";
import { chatId, selectDetail, splitPanes, workspaceLayout } from "./workspace-layout.ts";
import type { WorkspaceRoute } from "./workspace-layout.ts";

type StackProps = ComponentProps<typeof Stack>;

interface StackDescriptor {
  readonly options: { readonly presentation?: string; readonly animation?: string };
}

interface StackContentProps {
  readonly state: { readonly index: number; readonly routes: readonly WorkspaceRoute[] };
  readonly descriptors: Readonly<Record<string, StackDescriptor>>;
}

/**
 * The root stack's `layout`. A compact window draws the stack as it is. A regular-width window
 * draws the same navigation state as two native stacks side by side: the Inbox in a sidebar, and
 * every page above it in the detail. Nothing remembers which pane a page was in, so resizing the
 * window, rotating it or leaving Split View keeps the chat, its draft and whatever is pushed. A
 * selected chat takes the last one's place without sliding in; the pages above it still slide.
 *
 * `layout` receives the stack's content element as its children, and the workspace renders it
 * once per pane with that pane's routes. Should a later Expo Router hand over something else, the
 * window stays one stack.
 *
 * Expo Router's own `SplitView` can't do this yet: with react-native-screens 4.30 its columns hold
 * no stack screen, so the Inbox's `Stack.Toolbar` and `Stack.SearchBar` have nowhere to register,
 * and it must be the root navigator, which the sheets need to be a stack.
 */
export const workspaceStackLayout: NonNullable<StackProps["layout"]> = ({ children }) => (
  <Workspace>{children}</Workspace>
);

/** The root stack's `screenLayout`: a sheet or a full-screen page covers the window, not its pane. */
export const workspaceScreenLayout: NonNullable<StackProps["screenLayout"]> = ({
  options,
  children,
}) =>
  coversWindow(options.presentation) ? (
    <ViewportBottomOffset value={0}>
      <PaneWidth value={undefined}>{children}</PaneWidth>
    </ViewportBottomOffset>
  ) : (
    children
  );

/**
 * The root stack's router: in a regular-width window, going to a chat or to New Agent replaces
 * the page beside the Inbox rather than stacking on it. It reads the window when the action runs,
 * because a router outlives every render.
 */
export const workspaceRouter: NonNullable<StackProps["UNSTABLE_router"]> = (original) => ({
  getStateForAction: (state, action, options) => {
    const result = original.getStateForAction(state, action, options);

    if (!isActionHandled(result)) return result;

    if (workspaceLayout(Dimensions.get("window").width).kind === "compact") return result;
    const selected = selectDetail(state, result.state, action.type);

    return selected === result.state
      ? result
      : { ...result, state: selected, affectedRouteKey: selected.routes[selected.index]?.key };
  },
});

function Workspace({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const windowWidth = useWindowDimensions().width;
  const layout = workspaceLayout(windowWidth);
  const content = stackContent(children);

  if (content === undefined) return children;
  const { element, state, descriptors } = content;
  const modal = (route: WorkspaceRoute) =>
    coversWindow(descriptors[route.key]?.options.presentation);
  const active = state.routes.slice(0, state.index + 1);
  const panes = layout.kind === "regular" ? splitPanes(active, modal) : undefined;
  const sidebarWidth = layout.kind === "regular" && panes !== undefined ? layout.sidebarWidth : 0;
  const root = panes?.detail[0];

  // WARNING: keep the detail at the same place in the tree in both layouts, or the chat and its draft remount when the window changes width.
  return (
    <View style={styles.row}>
      {panes === undefined ? null : (
        <View
          key="sidebar"
          style={[styles.sidebar, { width: sidebarWidth, borderEndColor: theme.divider }]}
        >
          <PaneWidth value={sidebarWidth}>
            <PaneContext
              value={{ kind: "sidebar", selectedChat: chatId(root), covered: active.some(modal) }}
            >
              {cloneElement(element, {
                state: { index: panes.sidebar.length - 1, routes: panes.sidebar },
              })}
            </PaneContext>
          </PaneWidth>
        </View>
      )}
      <View key="detail" style={[styles.fill, { backgroundColor: theme.paper }]}>
        <PaneWidth value={panes === undefined ? undefined : windowWidth - sidebarWidth}>
          <PaneContext
            value={panes === undefined ? undefined : { kind: "detail", rootKey: root?.key }}
          >
            {panes === undefined ? (
              element
            ) : root === undefined ? (
              <View style={styles.empty}>
                <Unavailable
                  title="No Chat Selected"
                  description="Choose a chat, or start a new agent."
                  systemImage="bubble.left.and.text.bubble.right"
                />
              </View>
            ) : (
              cloneElement(element, {
                state: {
                  index: panes.detail.length - 1,
                  routes: [...panes.detail, ...state.routes.slice(state.index + 1)],
                },
                descriptors: withoutEntrance(descriptors, root.key),
              })
            )}
          </PaneContext>
        </PaneWidth>
      </View>
    </View>
  );
}

interface StackContent extends StackContentProps {
  readonly element: ReactElement<Partial<StackContentProps>>;
}

function stackContent(children: ReactNode): StackContent | undefined {
  if (!isValidElement<Partial<StackContentProps>>(children)) return undefined;
  const { state, descriptors } = children.props;

  if (state === undefined || descriptors === undefined || !Array.isArray(state.routes)) {
    return undefined;
  }

  return { element: children, state, descriptors };
}

function withoutEntrance(
  descriptors: StackContentProps["descriptors"],
  rootKey: string,
): StackContentProps["descriptors"] {
  const root = descriptors[rootKey];

  if (root === undefined) return descriptors;

  return {
    ...descriptors,
    [rootKey]: { ...root, options: { ...root.options, animation: "none" } },
  };
}

function coversWindow(presentation: string | undefined): boolean {
  return presentation !== undefined && presentation !== "card";
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: "row" },
  fill: { flex: 1 },
  sidebar: { borderEndWidth: sizes.hairline },
  empty: { flex: 1, justifyContent: "center" },
});
