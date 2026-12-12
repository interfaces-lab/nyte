import type { ComponentProps } from "react";
import { isActionHandled } from "expo-router";
import type { Stack } from "expo-router/stack";
import { PRIMARY_TAB_ROUTES } from "./inbox-navigation.ts";

type StackProps = ComponentProps<typeof Stack>;
const RUN_SHEET = "chat/[id]/run";

export const twoLevelTabRouter: NonNullable<StackProps["UNSTABLE_router"]> = (original) => ({
  getStateForAction: (state, action, options) => {
    const result = original.getStateForAction(state, action, options);
    if (!isActionHandled(result)) return result;
    const next = result.state;
    const active = next.routes.slice(0, next.index + 1);
    const start = active.findLastIndex((route) => PRIMARY_TAB_ROUTES.has(route.name));
    if (start < 0) return result;
    const detail = active.slice(start + 1).findLast((route) => route.name !== RUN_SHEET);
    const last = active.at(-1);
    const visible = [active[start], detail, last?.name === RUN_SHEET ? last : undefined].filter(
      (route) => route !== undefined,
    );
    if (visible.length === active.length) return result;
    const routes = [...visible, ...next.routes.slice(next.index + 1)];
    return {
      ...result,
      state: { ...next, index: visible.length - 1, routes },
      affectedRouteKey: visible.at(-1)?.key,
    };
  },
});
