export type ParityMode = "light" | "dark";

export type ScenarioId =
  | "sidebar"
  | "sidebar-search"
  | "transcript"
  | "composer"
  | "composer-blank"
  | "model-picker"
  | "activity-approval"
  | "activity-question"
  | "activity-secret"
  | "needs-you"
  | "window-full";

export interface ScenarioSpec {
  readonly id: ScenarioId;
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

export const PARITY_MODES: readonly ParityMode[] = ["light", "dark"];

export const SCENARIOS: readonly ScenarioSpec[] = [
  { id: "sidebar", label: "Sidebar (ChatList + AccountFooter)", width: 320, height: 820 },
  { id: "sidebar-search", label: "Sidebar Search Palette", width: 760, height: 560 },
  { id: "transcript", label: "Transcript (All Turn & Tool Kinds)", width: 920, height: 1400 },
  { id: "composer", label: "Composer (Active Chat + Queue + Footer)", width: 820, height: 420 },
  { id: "composer-blank", label: "Composer (Blank New Chat Screen)", width: 920, height: 640 },
  { id: "model-picker", label: "Model Picker Popover", width: 520, height: 560 },
  { id: "activity-approval", label: "Activity Tray (Approval / Permission)", width: 760, height: 340 },
  { id: "activity-question", label: "Activity Tray (Questionnaire)", width: 760, height: 460 },
  { id: "activity-secret", label: "Activity Tray (Secret Request)", width: 760, height: 360 },
  { id: "needs-you", label: "NeedsYou Bell + Popover List", width: 520, height: 460 },
  { id: "window-full", label: "Full Desktop Window (1280x820)", width: 1280, height: 820 },
];

export const DEFAULT_SCENARIO: ScenarioId = "window-full";

export function parseParityQuery(search: string): {
  readonly scenario: ScenarioId;
  readonly mode: ParityMode;
} {
  const params = new URLSearchParams(search);
  const rawScenario = params.get("scenario");
  const rawMode = params.get("mode");

  const scenario =
    SCENARIOS.find((item) => item.id === rawScenario)?.id ?? DEFAULT_SCENARIO;
  const mode: ParityMode = rawMode === "dark" ? "dark" : "light";

  return { scenario, mode };
}
