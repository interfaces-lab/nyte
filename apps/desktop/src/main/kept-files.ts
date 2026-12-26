import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { ShellKeptText, ShellStoredText } from "../shared/bridge-contract.ts";
import { writeAtomically } from "./write-atomically.ts";

const NAME = /^(?<id>[\da-f-]{36})\.json$/u;

export interface KeptFiles {
  /** Resolves once the text is on disk. */
  readonly keep: (text: ShellKeptText) => Promise<string>;
  /** A text that can't be removed isn't listed any more, and `sweep` tries again. */
  readonly drop: (id: string) => Promise<void>;
  readonly sweep: () => Promise<void>;
  readonly list: () => Promise<readonly ShellStoredText[]>;
}

/** Unsaved text on disk, one private file for each, for a server that takes it back. */
export function keptFiles(folder: string): KeptFiles {
  const find = (id: string): string => join(folder, `${id}.json`);
  const dropped = new Set<string>();

  const sweep = async (): Promise<void> => {
    for (const id of dropped) {
      try {
        await rm(find(id), { force: true });
        dropped.delete(id);
      } catch (cause) {
        console.error(`Couldn't remove kept text ${id}`, cause);
      }
    }
  };

  return {
    keep: async (text) => {
      const id = randomUUID();

      await writeAtomically(find(id), JSON.stringify(text));

      return id;
    },
    drop: async (id) => {
      if (!NAME.test(`${id}.json`)) return;
      dropped.add(id);
      await sweep();
    },
    sweep,
    list: async () => {
      const names = await readdir(folder).catch(() => []);
      const texts = await Promise.all(
        names.map(async (name) => {
          const id = NAME.exec(name)?.groups?.["id"];
          const stored = await readFile(join(folder, name), "utf8").catch(() => undefined);

          return id === undefined || stored === undefined || dropped.has(id)
            ? []
            : [{ id, stored }];
        }),
      );

      return texts.flat();
    },
  };
}

/** Removes what an app that ended while it wrote left behind. Call it before anything is written. */
export function sweepPartial(folder: string): void {
  if (!existsSync(folder)) return;
  for (const name of readdirSync(folder)) if (name.endsWith(".tmp")) rmSync(join(folder, name));
}
