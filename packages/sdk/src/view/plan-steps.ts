import type { ToolPart } from "./step-parts.ts";

/**
 * The name of the tool that sets the agent's plan. It is Codex's name for it, and the server reads
 * Claude Code's `TodoWrite` calls under it too.
 */
export const PLAN_TOOL = "update_plan";

/** A plan step's status in Nyte's words, whichever agent set the plan; see {@linkcode planSteps}. */
export type PlanStatus = "pending" | "active" | "done";

/** One step of the plan a {@linkcode PLAN_TOOL} call set. */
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
 * The steps a plan call set, read from its `plan` list of `{step, status}`. A step with no words,
 * or with a status neither Codex nor Claude Code sends, is left out.
 */
export function planSteps(args: ToolPart["args"]): readonly PlanStep[] {
  const plan: unknown = args?.["plan"];

  return (Array.isArray(plan) ? plan : []).flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null) return [];
    const words = "step" in item && typeof item.step === "string" ? item.step : "";
    const status = PLAN_STATUSES.get("status" in item ? item.status : undefined);

    return words.trim() === "" || status === undefined ? [] : [{ text: words, status }];
  });
}
