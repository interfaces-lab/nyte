import { Type } from "typebox";
import { localArea, readStored } from "../lib/storage.ts";

export type JournalArea = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

const PREFIX = "nyte:journal:v1:";

const receiptSchema = Type.Object({ id: Type.String() });

export function journaledReceipts(): ReadonlySet<string> {
  const area = localArea();

  if (area === undefined) return new Set();

  return new Set(
    journalKeys(area).flatMap((key) => {
      const entry = readStored(area, key, receiptSchema, undefined);

      return entry === undefined ? [] : [entry.id];
    }),
  );
}

function journalKeys(area: JournalArea): readonly string[] {
  return Array.from({ length: area.length }, (_, index) => area.key(index)).flatMap((key) =>
    key?.startsWith(PREFIX) === true ? [key] : [],
  );
}
