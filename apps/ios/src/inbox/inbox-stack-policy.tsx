import type { ComponentProps } from "react";
import { isActionHandled } from "expo-router";
import type { Stack } from "expo-router/stack";
import { INBOX_TAB_ANCHORS } from "./inbox-navigation.ts";

type StackProps = ComponentProps<typeof Stack>;
export const PRIMARY_TAB_ROUTES: ReadonlySet<string> = new Set<string>(
  Object.values(INBOX_TAB_ANCHORS).map((tab) => tab.anchor),
);
const RUN_SHEET_ROUTE = "chat/[id]/run";

export const twoLevelTabRouter: NonNullable<StackProps["UNSTABLE_router"]> = (original) => ({
  getStateForAction: (state, action, options) => {
    const result = original.getStateForAction(state, action, options);
    if (!isActionHandled(result)) return result;
    const next = result.state;
    const active = next.routes.slice(0, next.index + 1);
    const primary = active.find((route) => PRIMARY_TAB_ROUTES.has(route.name));
    const detailIndex = active.findLastIndex(
      (route) => !PRIMARY_TAB_ROUTES.has(route.name) && route.name !== RUN_SHEET_ROUTE,
    );
    const detail = active[detailIndex];
    if (primary === undefined) return result;
    const sheet = active.slice(detailIndex + 1).findLast((route) => route.name === RUN_SHEET_ROUTE);
    const visible = [
      primary,
      ...(detail === undefined ? [] : [detail]),
      ...(sheet === undefined ? [] : [sheet]),
    ];
    if (visible.length === active.length) return result;
    const routes = [...visible, ...next.routes.slice(next.index + 1)];
    return {
      ...result,
      state: { ...next, index: visible.length - 1, routes },
      affectedRouteKey: visible.at(-1)?.key,
    };
  },
});
