import { parseJson } from "../read.ts";
import type { Json } from "../read.ts";

const FIELD =
  /[{,]\s*"[^"\\]*(?:\\.[^"\\]*)*"\s*:\s*(?:"[^"\\]*(?:\\.[^"\\]*)*"|true|false|null|-?[\d.]+(?=[\s,}]))\s*/uy;

/** The fields already complete at the start of a tool call's input, while the rest is still being written. */
export function readFirstFields(json: string): Json {
  let end = 0;

  FIELD.lastIndex = json.length - json.trimStart().length;
  while (FIELD.test(json)) end = FIELD.lastIndex;

  return parseJson(`${json.slice(0, end)}}`) ?? {};
}
