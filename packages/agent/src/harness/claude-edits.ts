import path from "node:path";
import type { ChatsWrite } from "@nyte-ai/sdk/server";
import { nonEmpty, record, records, str } from "../read.ts";
import type { Json } from "../read.ts";
import { readFileText } from "./harness.ts";
import { undoHunks } from "./hunks.ts";

/** The files a call changed, from its structured result. */
export function readToolEdits(output: Json, cwd: string): ChatsWrite[] {
  const commandDiff = record(output["bashEditDiff"]);

  if (commandDiff !== undefined) return readCommandEdits(commandDiff, cwd);
  const notebook = nonEmpty(output["notebook_path"]);

  if (notebook !== undefined) {
    if (nonEmpty(output["error"]) !== undefined) return [];

    return [
      {
        path: path.resolve(cwd, notebook),
        old_text: str(output["original_file"]),
        new_text: str(output["updated_file"]),
      },
    ];
  }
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
