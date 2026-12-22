import type { ToolPart } from "./step-parts.ts";

export const PLAN_TOOL = "update_plan";

export type PlanStatus = "pending" | "active" | "done";

export interface PlanStep {
  readonly text: string;
  readonly status: PlanStatus;
}

const PLAN_STATUSES = new Map<unknown, PlanStatus>([
  ["pending", "pending"],
  ["inProgress", "active"],
  ["in_progress", "active"],
  ["completed", "done"],
]);

export function planSteps(args: ToolPart["args"]): readonly PlanStep[] {
  const plan: unknown = args?.["plan"];

  return (Array.isArray(plan) ? plan : []).flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null) return [];
    const words = "step" in item && typeof item.step === "string" ? item.step : "";
    const status = PLAN_STATUSES.get("status" in item ? item.status : undefined);

    return words.trim() === "" || status === undefined ? [] : [{ text: words, status }];
  });
}
