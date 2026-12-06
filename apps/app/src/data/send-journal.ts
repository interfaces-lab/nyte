import { Type } from "typebox";
import { localArea, readStored } from "../lib/storage.ts";

export function journaledReceipts(): ReadonlySet<string> {
  const area = localArea();

  if (area === undefined) return new Set();

  return new Set(
    Array.from({ length: area.length }, (_, index) => area.key(index)).flatMap((key) => {
      const entry =
        key?.startsWith("nyte:journal:v1:") === true
          ? readStored(area, key, Type.Object({ id: Type.String() }), undefined)
          : undefined;

      return entry === undefined ? [] : [entry.id];
    }),
  );
}
