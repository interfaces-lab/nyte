import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readlinkSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";

const ROOT = "/tmp/w";

/** Makes an empty folder whose path tells an agent nothing about the run. */
export function neutralFolder(): string {
  mkdirSync(ROOT, { recursive: true });
  const folder = path.join(realpathSync(ROOT), randomBytes(4).toString("hex"));
  mkdirSync(folder);
  return folder;
}

/** Removes a results folder and the neutral folders its links lead to. */
export function removeResults(results: string): void {
  for (const target of findLinks(results)) {
    const folder = /^\/private\/tmp\/w\/[0-9a-f]{8}(?=\/|$)/u.exec(target)?.[0];
    if (folder !== undefined) rmSync(folder, { recursive: true, force: true });
  }
  rmSync(results, { recursive: true, force: true });
}

function findLinks(folder: string): string[] {
  if (lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() !== true) return [];
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const at = path.join(folder, entry.name);
    if (entry.isSymbolicLink()) return [readlinkSync(at)];
    return entry.isDirectory() ? findLinks(at) : [];
  });
}
