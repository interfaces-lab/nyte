import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { basename, dirname, extname, join, parse, relative } from "node:path";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ShellAsideText } from "../shared/bridge-contract.ts";
import { writeAtomically } from "./write-atomically.ts";

const GATHER_MS = 1000;

export interface AsideFile extends ShellAsideText {
  /** The file that has the text now. */
  readonly file: string;
}

/** Tells the owner of texts that are set aside. Resolves to "discard" when they don't want them. */
export type TellAside = (files: readonly AsideFile[]) => Promise<"keep" | "discard">;

/**
 * Puts unsaved text that has no file to go back to in a plain file, and tells the owner of all that
 * came within a moment. Resolves once they answered, which is when the text may go from where it was:
 * until then the next start finds it there and tells them again.
 */
export function setAside(folder: string, tell: TellAside): (text: ShellAsideText) => Promise<void> {
  const going = new Map<string, Promise<void>>();
  let gathered: AsideFile[] = [];
  let telling: Promise<void> | undefined;

  const tellAll = async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, GATHER_MS));
    const files = gathered;

    gathered = [];
    telling = undefined;
    if ((await tell(files)) === "discard") {
      await Promise.all(files.map(({ file }) => rm(file, { force: true })));
    }
  };

  const put = async (text: ShellAsideText): Promise<void> => {
    const file = await writeAside(folder, text);

    gathered.push({ ...text, file });
    await (telling ??= tellAll());
  };

  return (text) => {
    const name = nameAside(text);
    const done = going.get(name) ?? put(text).finally(() => going.delete(name));

    going.set(name, done);

    return done;
  };
}

async function writeAside(folder: string, text: ShellAsideText): Promise<string> {
  const { name, ext } = parse(nameAside(text));

  for (let copy = 1; ; copy += 1) {
    const file = join(folder, `${name}${copy === 1 ? "" : `-${String(copy)}`}${ext}`);
    const there = existsSync(file) ? await readFile(file, "utf8") : undefined;

    if (there === undefined) await writeAtomically(file, text.text);
    if (there === undefined || there === text.text) return file;
  }
}

const STEM_BYTES = 100;

const EXTENSION_BYTES = 20;

function nameAside({ path, text }: ShellAsideText): string {
  const full = extname(path);
  // WARNING: a file name has room for 255 bytes, and writing it whole takes 41 more than its own.
  const extension = Buffer.byteLength(full) > EXTENSION_BYTES ? "" : full;
  const hash = createHash("sha256").update(`${path}\0${text}`).digest("hex");
  let stem = "";

  for (const character of basename(path, extension)) {
    if (Buffer.byteLength(stem + character) > STEM_BYTES) break;
    stem += character;
  }

  return `${stem}-${hash.slice(0, 8)}${extension}`;
}

function findFolder(path: string): string {
  const folder = dirname(path);

  // WARNING: a file may be where the folder was.
  return folder === path || (existsSync(folder) && statSync(folder).isDirectory())
    ? folder
    : findFolder(folder);
}

/**
 * Sets aside the unsaved text a server holds for files that can't be opened any more. One that fails
 * stays in the server, and so does one that was typed on while the owner was asked.
 */
export async function setAsideLost(
  connection: Pick<Connection, "call">,
  aside: (text: ShellAsideText) => Promise<void>,
): Promise<void> {
  const { documents = [] } = await connection.call("server.work", {});

  const setOneAside = async (path: string): Promise<void> => {
    const folder = findFolder(path);
    const address = { folder, path: relative(folder, path) };
    const held = await connection.call("documents.read", address);
    const why = folder === dirname(path) ? held.unreadable : "Its folder is gone.";

    if (why === undefined || held.dirty !== true) return;
    await aside({ path, text: held.text, why });
    // WARNING: a server that started again meanwhile counts versions from 1 again.
    const now = await connection.call("documents.read", address);

    if (now.text !== held.text) return;
    await connection.call("documents.reload", { ...address, version: now.version });
  };

  await Promise.all(
    documents.map(({ path }) =>
      setOneAside(path).catch((cause: unknown) =>
        console.error(`Couldn't set aside the unsaved text of ${path}`, cause),
      ),
    ),
  );
}
