import path from "node:path";
import type { ChatsWrite } from "@nyte-ai/sdk/server";
import { nonEmpty, num, record, records, str, strings } from "../read.ts";
import type { Json } from "../read.ts";
import { readFileText } from "./harness.ts";

const NO_NEWLINE = "\\";

/** The files a call of the main agent changed, from the structured result Claude Code sends with it. */
export function readToolEdits(output: Json, cwd: string): ChatsWrite[] {
  const commandDiff = record(output["bashEditDiff"]);

  if (commandDiff !== undefined) return readCommandEdits(commandDiff, cwd);
  const file = nonEmpty(output["filePath"]);
  const before = str(output["originalFile"]);
  const content = str(output["content"]);
  const oldString = nonEmpty(output["oldString"]);

  if (file === undefined || output["staged"] === true) return [];
  const absolute = path.resolve(cwd, file);

  if ((output["type"] === "create" || output["type"] === "update") && content !== undefined) {
    return [{ path: absolute, old_text: before, new_text: content }];
  }
  if (before === undefined || oldString === undefined) return [];
  const newString = str(output["newString"]) ?? "";
  const after = !before.includes(oldString)
    ? readFileText(absolute)
    : output["replaceAll"] === true
      ? before.split(oldString).join(newString)
      : before.replace(oldString, () => newString);

  return after === undefined ? [] : [{ path: absolute, old_text: before, new_text: after }];
}

function readCommandEdits(diff: Json, cwd: string): ChatsWrite[] {
  // WARNING: a shared diff also holds what something else changed in the folder meanwhile.
  if (diff["shared"] === true) return [];

  return records(diff["files"]).flatMap((file): ChatsWrite[] => {
    const name = nonEmpty(file["filePath"]);
    const hunks = records(file["hunks"]);

    if (name === undefined || hunks.length === 0) return [];
    const absolute = path.resolve(cwd, name);

    if (file["deleted"] === true) {
      return [{ path: absolute, old_text: undoHunks("", hunks) }];
    }
    const after = readFileText(absolute);

    if (after === undefined) return [];
    if (file["created"] === true) return [{ path: absolute, new_text: after }];
    const before = undoHunks(after, hunks);

    return before === undefined ? [] : [{ path: absolute, old_text: before, new_text: after }];
  });
}

/** What a file held before the hunks, or undefined when it no longer holds what they wrote. */
export function undoHunks(after: string, hunks: readonly Json[]): string | undefined {
  const lines = after === "" ? [] : (after.match(/[^\n]*\n|[^\n]+$/gu) ?? []);
  const before: string[] = [];
  let at = 0;

  for (const hunk of hunks) {
    const added = num(hunk["newLines"]) ?? 0;
    const start = (num(hunk["newStart"]) ?? 1) - (added === 0 ? 0 : 1);

    if (start > at) before.push(...lines.slice(at, start));
    at = Math.max(at, added === 0 && lines.length === 0 ? 0 : start);
    const changes = strings(hunk["lines"]);

    for (const [index, change] of changes.entries()) {
      const kind = change[0];

      if (kind === NO_NEWLINE) continue;
      const line = `${change.slice(1)}${changes[index + 1]?.[0] === NO_NEWLINE ? "" : "\n"}`;

      if (kind !== "-") {
        if (lines[at] !== line) return undefined;
        at += 1;
      }
      if (kind !== "+") before.push(line);
    }
  }

  return [...before, ...lines.slice(at)].join("");
}

const CREATED = /^File created/u;

/** The file a subagent's call changed. Claude Code sends only the call and its text for these, so a change that can't be told for certain is left out. */
export function readSubagentEdit(call: Json, resultText: string, cwd: string): ChatsWrite[] {
  const input = record(call["input"]);
  const file = nonEmpty(input?.["file_path"]);

  if (input === undefined || file === undefined) return [];
  const absolute = path.resolve(cwd, file);
  const after = readFileText(absolute);

  if (after === undefined) return [];
  if (call["name"] === "Write") {
    return CREATED.test(resultText) ? [{ path: absolute, new_text: after }] : [];
  }
  const newString = nonEmpty(input["new_string"]);

  if (call["name"] !== "Edit" || input["replace_all"] === true || newString === undefined) {
    return [];
  }
  const [head, tail, ...more] = after.split(newString);

  if (head === undefined || tail === undefined || more.length > 0) return [];

  return [
    {
      path: absolute,
      old_text: `${head}${str(input["old_string"]) ?? ""}${tail}`,
      new_text: after,
    },
  ];
}
