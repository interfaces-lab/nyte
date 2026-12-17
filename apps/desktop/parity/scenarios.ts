const SCENARIO_IDS = [
  "chat-01-new-chat",
  "chat-02-completed-turn",
  "chat-03-streaming-reply",
  "chat-04-queued-follow-up",
  "chat-05-steered-message",
  "chat-06-question",
  "chat-07-secret-request",
  "chat-08-chat-search",
  "chat-09-collapsed-sidebar",
] as const;

export type ScenarioId = (typeof SCENARIO_IDS)[number];

export type ParityMaterial = "paper" | "glass" | "classic";

export function parseParityQuery(search: string): {
  readonly scenario: ScenarioId;
  readonly mode: "light" | "dark";
  readonly material: ParityMaterial;
} {
  const params = new URLSearchParams(search);
  const rawScenario = params.get("scenario");
  const rawMaterial = params.get("material");
  const material: ParityMaterial =
    rawMaterial === "glass" || rawMaterial === "classic" ? rawMaterial : "paper";

  return {
    scenario: SCENARIO_IDS.find((id) => id === rawScenario) ?? "chat-01-new-chat",
    mode: params.get("mode") === "dark" ? "dark" : "light",
    material,
  };
}
