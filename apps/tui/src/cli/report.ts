import { errorClass, jsonStatus, shellCommand } from "./errors.ts";
import type { CliError, NextStep } from "./errors.ts";
import type { Presentation } from "./mode.ts";

const SGR = { bold: "1", red: "31", green: "32", cyan: "36" } as const;

const VALUE_COLUMN = 18;

export function paint(presentation: Presentation, style: keyof typeof SGR, text: string): string {
  return presentation.color ? `\u001B[${SGR[style]}m${text}\u001B[0m` : text;
}

/** Text from the server or a file, made safe to print: a control character can't move the cursor or hide a line. */
export function printable(text: string): string {
  return text.replaceAll(
    /[^\P{Cc}\n\t]/gu,
    (character) => String.raw`\x${(character.codePointAt(0) ?? 0).toString(16).padStart(2, "0")}`,
  );
}

function headline(error: CliError, presentation: Presentation): string {
  if (errorClass(error.reason) === "canceled") return error.message;

  return presentation.rich
    ? `${paint(presentation, "red", "✗")} ${error.message}`
    : `Error: ${error.message}`;
}

export function formatError(error: CliError, presentation: Presentation): string {
  return [
    headline(error, presentation),
    ...error.details.map((row) => `  ${row.label.padEnd(VALUE_COLUMN - 2)}${row.value}`),
    ...error.next
      .slice(0, 2)
      .flatMap((step) => [
        "",
        `  ${step.label}:`,
        `    ${paint(presentation, "cyan", shellCommand(step.argv))}`,
      ]),
  ].join("\n");
}

export function nextJson(steps: readonly NextStep[]) {
  return steps.map((step) => ({
    command: shellCommand(step.argv),
    argv: step.argv,
    when: step.label,
  }));
}

export function formatErrorJson(error: CliError): string {
  return JSON.stringify({
    status: jsonStatus(error.reason),
    reason: error.reason,
    message: error.message,
    ...(error.next.length === 0 ? {} : { next: nextJson(error.next) }),
    ...(error.data === undefined ? {} : { data: error.data }),
  });
}
