import type { ChatsObservation, ChatsObservedFinding } from "../server/client.ts";

export interface ObservedLine {
  readonly key: string;
  readonly path: string;
  readonly line: number;
  readonly place: string;
  readonly message: string;
}

export interface ObservationNotice {
  readonly summary: string;
  readonly checked: string;
  readonly compared: string | undefined;
  readonly findings: readonly ObservedLine[];
  readonly more: string | undefined;
  readonly unchecked: readonly string[];
  readonly declared: string | undefined;
}

const SCOPES_NAMED = 2;

function count(n: number, noun: string): string {
  return `${String(n)} ${noun}${n === 1 ? "" : "s"}`;
}

function named(scopes: readonly string[]): string {
  const names = scopes.map((scope) => (scope === "." ? "this folder" : scope));
  const shown = names.slice(0, SCOPES_NAMED);
  const rest = names.length - shown.length;

  if (rest > 0) return `${shown.join(", ")} and ${count(rest, "more folder")}`;

  return shown.join(" and ");
}

function collectScopes(
  findings: readonly ChatsObservedFinding[],
  status: ChatsObservedFinding["status"],
): string[] {
  return [
    ...new Set(findings.filter((found) => found.status === status).map((found) => found.scope)),
  ];
}

export function uncheckedLine(observation: ChatsObservation | undefined): string | undefined {
  if (observation?.state !== "unfinished" && observation?.state !== "unavailable") return undefined;

  return `Code not checked${observation.reason === undefined ? "" : `: ${observation.reason}`}`;
}

export function observationNotice(
  observation: ChatsObservation | undefined,
): ObservationNotice | undefined {
  if (observation === undefined) return undefined;

  const { counts, findings, scopes, answer } = observation;
  if (counts.new + counts.present === 0) return undefined;

  const fresh = collectScopes(findings, "new");
  const present = collectScopes(findings, "present");
  const sinceStart = fresh.every(
    (path) => scopes.find((scope) => scope.path === path)?.compared === "start",
  );
  const parts: string[] = [];

  if (counts.new > 0) {
    parts.push(
      `${count(counts.new, "new error")} in ${named(fresh)}${sinceStart ? "" : " since the last check"}${counts.fixed > 0 ? `, ${String(counts.fixed)} fixed` : ""}`,
    );
  }
  if (counts.present > 0) {
    parts.push(
      `${count(counts.present, "error")} present after this run in ${named(present)}${counts.new > 0 ? "," : ";"} no earlier check to compare`,
    );
  }

  const unchecked = (answer?.unchecked ?? []).map((left) => `${left.what}: ${left.why}`);
  if (unchecked.length > 0) parts.push("part not checked");

  const checkedScopes = named(scopes.map((scope) => scope.path));

  return {
    summary: parts.join("; "),
    checked: `${count(observation.changed, "file")} changed during this run. Checked ${checkedScopes}${answer?.checked === undefined ? "" : `: ${answer.checked}`}.`,
    compared:
      counts.new > 0 && !sinceStart
        ? "The folder also changed outside this run, so new means since the last check."
        : undefined,
    findings: findings.map((found, index) => ({
      key: `${found.path}:${String(found.line)}:${String(found.column)}:${String(index)}`,
      path: found.path,
      line: Math.max(found.line, 1),
      place: `${found.path}:${String(Math.max(found.line, 1))}`,
      message: found.message.replaceAll(/\s+/gu, " ").trim(),
    })),
    more:
      observation.more === undefined || observation.more === 0
        ? undefined
        : `${count(observation.more, "more error")} not listed`,
    unchecked,
    declared: answer?.declared,
  };
}
