import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export async function writeAtomically(path: string, contents: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;

  try {
    await writeFile(temporary, contents, { mode: 0o600, flush: true });
    await rename(temporary, path);
  } catch (cause: unknown) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw cause;
  }
}
