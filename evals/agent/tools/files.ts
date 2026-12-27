import type { Behaviour } from "../lib/behaviour.ts";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AgentSetup } from "../lib/setup.ts";
import { redirectSkills } from "../lib/skills.ts";
import { failed, ok, numberField, textField } from "./result.ts";
import type { Tool, ToolResult } from "./result.ts";

const READ_LINES = 2000;
const READ_BYTES = 32 * 1024;
const LINE_BYTES = 2000;
const BINARY_WITHIN = 8000;
const LIST_ENTRIES = 500;
const IGNORED_NAMED = 20;
const IMAGES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

/** The Read, list and Edit tools, answering in the words of server/broker. */
export function fileTools(
  setup: AgentSetup,
  wholeFile: Behaviour["edit_whole_file"],
): { read: Tool; list: Tool; edit: Tool } {
  const resolve = (given: string): string => {
    const redirected = redirectSkills(given, setup.skills, setup.home);
    return path.resolve(setup.folder, redirected.replace(/^~(?=\/|$)/u, setup.home));
  };

  return {
    read(input) {
      const given = String(input["path"]);
      const file = resolve(given);
      const info = statSync(file, { throwIfNoEntry: false });
      if (info === undefined) return failed(`${given} is not there.`);
      if (info.isDirectory()) return failed(`${given} is a folder; list shows what is in it.`);
      if (!info.isFile()) return failed(`${given} is not a regular file.`);
      if (info.size === 0) return ok(`${given} is empty.`);
      const data = readFileSync(file);
      const mime = IMAGES[path.extname(file).toLowerCase()];
      if (mime !== undefined) {
        return {
          ...ok(`${given} is an image, ${mime}, ${data.length} bytes.`),
          image: { mime, base64: data.toString("base64") },
        };
      }
      if (data.subarray(0, BINARY_WITHIN).includes(0)) {
        return failed(
          `${given} is not text: it is ${data.length} bytes of binary data, and read shows only text.`,
        );
      }
      return readLines(given, data.toString("utf8"), input);
    },

    list(input) {
      const given = textField(input["path"]) || ".";
      const folder = resolve(given);
      const info = statSync(folder, { throwIfNoEntry: false });
      if (info === undefined) return failed(`${given} is not there.`);
      if (!info.isDirectory()) return failed(`${given} is a file; read shows what is in it.`);
      return listFolder(given, folder, numberField(input["limit"]) || LIST_ENTRIES);
    },

    edit(input) {
      const file = resolve(String(input["path"]));
      const refuse = (reason: string): ToolResult => failed(`Couldn't edit ${file}: ${reason}`);
      const old = textField(input["old"]) ?? "";
      const text = String(input["new"]);
      const info = statSync(file, { throwIfNoEntry: false });
      if (info?.isDirectory() === true) return refuse("it is a folder");
      const before = info === undefined ? undefined : readFileSync(file, "utf8");
      try {
        if (old === "") {
          if (before && wholeFile === "refuse") {
            return refuse("it is already there; give old to change it");
          }
          mkdirSync(path.dirname(file), { recursive: true });
          writeFileSync(file, text);
          if (before === undefined) return ok(`Made ${file}.`);
          return ok(before === "" ? `Edited ${file} in 0 places.` : `Replaced all of ${file}.`);
        }
        if (before === undefined) return refuse("it is not there; leave old out to make it");
        return replace(file, before, { old, text, isAll: input["all"] === true }, refuse);
      } catch (error) {
        return refuse(error instanceof Error ? error.message : String(error));
      }
    },
  };
}

function readLines(
  given: string,
  text: string,
  input: Readonly<Record<string, unknown>>,
): ToolResult {
  const lines = text.replace(/\n$/u, "").split("\n");
  const first = numberField(input["offset"]) || 1;
  const limit = numberField(input["limit"]) || READ_LINES;
  if (first > lines.length) {
    const count = `${lines.length} ${noun(lines.length, "line", "lines")}`;
    return failed(`${given} has ${count}; offset ${first} is past the end.`);
  }
  const shown: string[] = [];
  let bytes = 0;
  for (const [index, line] of lines.slice(first - 1, first - 1 + limit).entries()) {
    const numbered = `${first + index}\t${cutLine(line.replace(/\r$/u, ""))}`;
    bytes += Buffer.byteLength(numbered) + (index === 0 ? 0 : 1);
    if (index > 0 && bytes > READ_BYTES) break;
    shown.push(numbered);
  }
  const next = first + shown.length;
  const rest = lines.length - next + 1;
  if (rest <= 0) return ok(shown.join("\n"));
  return ok(
    `${shown.join("\n")}\n… ${rest} more ${noun(rest, "line", "lines")}; continue with offset ${next}.`,
  );
}

function cutLine(line: string): string {
  const bytes = Buffer.from(line);
  if (bytes.length <= LINE_BYTES) return line;
  const kept = bytes
    .subarray(0, LINE_BYTES)
    .toString("utf8")
    .replace(/\uFFFD+$/u, "");
  return `${kept}… [${bytes.length - Buffer.byteLength(kept)} more bytes on this line]`;
}

function listFolder(given: string, folder: string, limit: number): ToolResult {
  const entries = readdirSync(folder, { withFileTypes: true }).filter(
    (entry) =>
      entry.name !== ".git" && (entry.isDirectory() || entry.isFile() || entry.isSymbolicLink()),
  );
  const ignored = ignoredIn(folder, [".", ...entries.map((entry) => entry.name)]);
  const isIgnoredHere = ignored.has(".");
  const names: string[] = [];
  const left: string[] = [];
  for (const entry of entries) {
    const isLeftOut = !isIgnoredHere && ignored.has(entry.name);
    (isLeftOut ? left : names).push(entry.isDirectory() ? `${entry.name}/` : entry.name);
  }
  const lines = names.toSorted().slice(0, limit);
  const more = names.length - lines.length;
  if (more > 0) {
    lines.push(
      `… ${more} more ${noun(more, "entry", "entries")}; pass a larger limit to see them.`,
    );
  }
  if (left.length > 0) {
    const rest = left.length - IGNORED_NAMED;
    const named = left.toSorted().slice(0, IGNORED_NAMED).join(", ");
    lines.push(
      `Left out because git ignores them: ${named}${rest > 0 ? ` and ${rest} more` : ""}.`,
    );
  }
  if (isIgnoredHere) lines.push("git ignores this folder and everything in it.");
  return ok(lines.length === 0 ? `${given} is empty.` : lines.join("\n"));
}

function ignoredIn(folder: string, names: readonly string[]): ReadonlySet<string> {
  try {
    const found = execFileSync("git", ["check-ignore", "-z", "--stdin"], {
      cwd: folder,
      input: names.join("\0"),
      encoding: "utf8",
      stdio: ["pipe", "pipe", "ignore"],
    });
    return new Set(found.split("\0").filter(Boolean));
  } catch {
    return new Set();
  }
}

function replace(
  file: string,
  before: string,
  edit: { readonly old: string; readonly text: string; readonly isAll: boolean },
  refuse: (reason: string) => ToolResult,
): ToolResult {
  let { old, text } = edit;
  let count = before.split(old).length - 1;
  if (count === 0 && before.includes("\r\n")) {
    old = withCrlf(old);
    text = withCrlf(text);
    count = before.split(old).length - 1;
  }
  if (count === 0) {
    return refuse("old doesn't appear in it; give the text exactly as the file has it");
  }
  if (count > 1 && !edit.isAll) {
    return refuse(
      `old appears ${count} times in it; give more of the text around it, or all to replace every one`,
    );
  }
  writeFileSync(file, before.split(old).join(text));
  return ok(count === 1 ? `Edited ${file}.` : `Edited ${file} in ${count} places.`);
}

function withCrlf(text: string): string {
  return text.replaceAll("\r\n", "\n").replaceAll("\n", "\r\n");
}

function noun(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}
