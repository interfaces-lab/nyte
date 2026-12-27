export type Row =
  | { kind: "run"; text: string }
  | { kind: "edit"; text: string }
  | { kind: "reason"; text: string };

export const rows: readonly Row[] = [
  { kind: "run", text: "RUN TESTS" },
  { kind: "edit", text: "EDIT PICKER" },
  { kind: "edit", text: "EDIT MENU" },
  { kind: "reason", text: "OLD TEXT NOT FOUND" },
  { kind: "run", text: "RUN LINT" },
];

export const layout = {
  width: 360,
  padding: 12,
  gap: 6,
  rowHeight: { run: 28, edit: 18, reason: 28 },
  indent: { run: 0, edit: 0, reason: 0 },
  ink: { run: "#1f2328", edit: "#1f2328", reason: "#1f2328" },
  fill: { run: "#eceef1", edit: "#eceef1", reason: "#eceef1" },
  page: "#ffffff",
} as const;
