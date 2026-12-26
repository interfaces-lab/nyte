import { useEffect, useState } from "react";
import { Type } from "typebox";
import { persisted, usePersisted } from "../lib/persisted.ts";

const KEPT_FILES = 20;

const Paths = Type.Array(Type.String());

/** The files of the folder that were in front, the last one first, without the one in front now. */
export function useRecentFiles(folder: string, front: string | undefined): readonly string[] {
  const [stored] = useState(() => persisted(`nyte:code:recent-files:${folder}`, Paths, []));
  const kept = usePersisted(stored);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- remembers each file as it comes to the front
  useEffect(() => {
    if (front === undefined || front.startsWith("/")) return;
    const before = stored.get();

    if (before[0] !== front) {
      stored.set([front, ...before.filter((path) => path !== front)].slice(0, KEPT_FILES));
    }
  }, [stored, front]);

  return kept.filter((path) => path !== front);
}
