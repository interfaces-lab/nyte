import { readFile } from "node:fs/promises";
import { Type } from "typebox";
import { Compile } from "typebox/compile";
import type { UpdateChannel } from "@nyte-ai/app/contract/bridge.ts";
import { writeAtomically } from "../write-atomically.ts";

const updateSettings = Compile(
  Type.Object({ channel: Type.Enum(["stable", "nightly"]) }, { additionalProperties: false }),
);

export class UpdateSettingsStore {
  private readonly path: string;

  constructor(path: string) {
    this.path = path;
  }

  async read(): Promise<UpdateChannel | undefined> {
    try {
      return updateSettings.Parse(JSON.parse(await readFile(this.path, "utf8"))).channel;
    } catch {
      return undefined;
    }
  }

  write(channel: UpdateChannel): Promise<void> {
    return writeAtomically(this.path, `${JSON.stringify({ channel })}\n`);
  }
}
