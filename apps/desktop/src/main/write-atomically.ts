import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * Replaces `path` with `contents` in one step, so a reader never sees half a write. Each write goes
 * through a temporary file of its own, so writes to one path at once don't trip over each other;
 * the last to finish is the one kept.
 */
export async function writeAtomically(path: string, contents: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;

  try {
    await writeFile(temporary, contents, { mode: 0o600 });
    await rename(temporary, path);
  } catch (cause: unknown) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw cause;
  }
}
