import { listenerSet } from "../lib/listener-set.ts";

/** Told each time a document of this window is written to its file. */
export const documentSaves = listenerSet();
