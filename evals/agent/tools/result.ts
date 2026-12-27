/** What a tool answers with. */
export interface ToolResult {
  readonly output: string;
  readonly outcome: "ok" | "error";
  readonly image?: { readonly mime: string; readonly base64: string };
}

/** A tool's behaviour. Its input fits the tool's schema when it is called. */
export type Tool = (input: Readonly<Record<string, unknown>>) => ToolResult | Promise<ToolResult>;

/** An answer the tool gives when it did its work. */
export const ok = (output: string): ToolResult => ({ output, outcome: "ok" });

/** An answer the tool gives when it couldn't do its work. */
export const failed = (output: string): ToolResult => ({ output, outcome: "error" });

/** The text in an input field, or nothing when it was left out. */
export function textField(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** The number in an input field, or nothing when it was left out. */
export function numberField(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}
