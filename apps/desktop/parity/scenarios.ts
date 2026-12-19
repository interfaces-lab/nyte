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

/**
 * How a parity capture draws the window's translucent surfaces.
 *
 * - `paper` paints them with the opaque chrome and surface colours, since a capture has no
 *   desktop behind the window.
 * - `glass` leaves the window transparent, so an audit reads the real alpha and can composite it
 *   over a known backdrop.
 * - `classic` draws the opaque surfaces the app uses when Reduce Transparency is on.
 */
export type ParityMaterial = "paper" | "glass" | "classic";

/**
 * Reads a parity page's query string. `scenario`, `mode` and `material` fall back to the first
 * scenario, light mode and `paper` when they are missing or unknown.
 */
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
