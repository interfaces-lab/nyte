import { watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import process from "node:process";
import { Type } from "typebox";
import { Value } from "typebox/value";

/** One JSON value per setting, by name; the apps own what each one means. */
export type DeviceRecord = Readonly<Record<string, unknown>>;

/** The settings that belong to this Mac rather than to a Nyte server: what the device file holds. */
export interface DeviceSettings {
  read(): Promise<DeviceRecord>;
  /** Sets `key` to `value`, or removes it when `value` is null. */
  write(key: string, value: unknown): Promise<DeviceRecord>;
  /** Calls `listener` with the record whenever the file changes, by this process or another. */
  watch(listener: (record: DeviceRecord) => void): () => void;
}

/** The device file: `NYTE_SETTINGS`, or `settings.json` in Nyte's folder under `appData`. */
export function deviceSettingsPath(appData: string): string {
  return process.env["NYTE_SETTINGS"] ?? join(appData, "Nyte", "settings.json");
}

const RecordType = Type.Record(Type.String(), Type.Unknown());

function record(text: string): DeviceRecord {
  try {
    const parsed: unknown = JSON.parse(text);

    return Value.Check(RecordType, parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function deviceSettings(path: string): DeviceSettings {
  let writing = Promise.resolve<DeviceRecord>({});

  const read = async (): Promise<DeviceRecord> => {
    try {
      return record(await readFile(path, "utf8"));
    } catch {
      return {};
    }
  };

  const write = (key: string, value: unknown): Promise<DeviceRecord> => {
    writing = writing
      .catch(() => ({}))
      .then(async () => {
        const next = { ...(await read()) };

        if (value === null) delete next[key];
        else next[key] = value;
        await mkdir(dirname(path), { recursive: true });
        const temporary = `${path}.${String(process.pid)}.tmp`;

        await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`);
        await rename(temporary, path);

        return next;
      });

    return writing;
  };

  return {
    read,
    write,
    watch(listener) {
      let watcher: FSWatcher | undefined;
      let last = "";
      let stopped = false;

      const changed = (): void => {
        void read().then((next) => {
          const text = JSON.stringify(next);

          if (stopped || text === last) return;
          last = text;
          listener(next);
        });
      };

      void read().then((first) => {
        last = JSON.stringify(first);
      });
      void mkdir(dirname(path), { recursive: true }).then(() => {
        if (stopped) return;
        watcher = watch(dirname(path), (_event, name) => {
          if (name === basename(path)) changed();
        });
      });

      return () => {
        stopped = true;
        watcher?.close();
      };
    },
  };
}
