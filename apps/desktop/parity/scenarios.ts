export type ParityMode = "light" | "dark";

export type ScenarioId =
  | "chat-01-new-chat"
  | "chat-02-completed-turn"
  | "chat-03-streaming-reply"
  | "chat-04-queued-follow-up"
  | "chat-05-steered-message"
  | "chat-06-question"
  | "chat-07-secret-request"
  | "chat-08-chat-search"
  | "chat-09-collapsed-sidebar";

export interface ScenarioSpec {
  readonly id: ScenarioId;
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

export const PARITY_MODES: readonly ParityMode[] = ["light", "dark"];

export const SCENARIOS: readonly ScenarioSpec[] = [
  { id: "chat-01-new-chat", label: "01 New chat", width: 1280, height: 820 },
  { id: "chat-02-completed-turn", label: "02 Completed turn", width: 1280, height: 820 },
  { id: "chat-03-streaming-reply", label: "03 Streaming reply", width: 1280, height: 820 },
  { id: "chat-04-queued-follow-up", label: "04 Queued follow-up", width: 1280, height: 820 },
  { id: "chat-05-steered-message", label: "05 Steered message", width: 1280, height: 820 },
  { id: "chat-06-question", label: "06 Question", width: 1280, height: 820 },
  { id: "chat-07-secret-request", label: "07 Secret request", width: 1280, height: 820 },
  { id: "chat-08-chat-search", label: "08 Chat search", width: 1280, height: 820 },
  { id: "chat-09-collapsed-sidebar", label: "09 Collapsed sidebar", width: 1280, height: 820 },
];

export const DEFAULT_SCENARIO: ScenarioId = "chat-01-new-chat";

export function parseParityQuery(search: string): {
  readonly scenario: ScenarioId;
  readonly mode: ParityMode;
} {
  const params = new URLSearchParams(search);
  const rawScenario = params.get("scenario");
  const rawMode = params.get("mode");

  const scenario = SCENARIOS.find((item) => item.id === rawScenario)?.id ?? DEFAULT_SCENARIO;
  const mode: ParityMode = rawMode === "dark" ? "dark" : "light";

  return { scenario, mode };
}
