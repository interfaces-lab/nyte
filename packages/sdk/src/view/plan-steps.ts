import type { ToolPartState } from "./work-to-messages.ts";

/** The tool that sets the agent's plan, as Codex names it and the agent saves Claude Code's. */
export const PLAN_TOOL = "update_plan";

/** A plan step's status in Nyte's words; see {@linkcode planSteps}. */
export type PlanStatus = "pending" | "active" | "done";

/** One step of the plan an {@linkcode PLAN_TOOL} call set. */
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

/**
 * The steps a plan call set, read from its `plan` of `{step, status}`. Steps without words or with
 * a status neither Codex nor Claude Code sends are left out.
 */
export function planSteps(args: ToolPartState["args"]): readonly PlanStep[] {
  const plan: unknown = args?.["plan"];

  return (Array.isArray(plan) ? plan : []).flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null) return [];
    const words = "step" in item && typeof item.step === "string" ? item.step : "";
    const status = PLAN_STATUSES.get("status" in item ? item.status : undefined);

    return words.trim() === "" || status === undefined ? [] : [{ text: words, status }];
  });
}
