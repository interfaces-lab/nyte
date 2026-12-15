import type { LanguageState } from "@nyte-ai/sdk/server";

export const LANGUAGE_STATE_LABELS: Readonly<Record<LanguageState, string>> = {
  starting: "Starting",
  ready: "Ready",
  failed: "Failed",
  missing: "Not installed",
};

export function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export function baseName(path: string): string {
  const clean = path.replace(/\/+$/u, "");
  const slash = clean.lastIndexOf("/");

  return slash < 0 ? clean : clean.slice(slash + 1);
}

export function plural(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}
