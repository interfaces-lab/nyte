import { createMMKV } from "react-native-mmkv";
import type { LaneSocket } from "@nyte-ai/sdk/server/terminal";
import { hostSocket } from "../computers/tailnet.ts";

const store = createMMKV({ id: "nyte.terminal" });
const CLIENT_KEY = "client";
const SIZE_KEY = "font-size";
const LAST_KEY = "last:";

export const fontSizes = { smallest: 8, usual: 11.5, largest: 18, step: 1 } as const;

export function savedFontSize(): number {
  return Number(store.getString(SIZE_KEY) ?? fontSizes.usual);
}

export function saveFontSize(size: number): void {
  store.set(SIZE_KEY, String(size));
}

export function lastTerminal(scope: string): string | undefined {
  return store.getString(LAST_KEY + scope);
}

export function rememberTerminal(scope: string, id: string): void {
  store.set(LAST_KEY + scope, id);
}

export function terminalClient(): string {
  const known = store.getString(CLIENT_KEY);

  if (known !== undefined) return known;
  const made = `phone-${crypto.randomUUID()}`;
  store.set(CLIENT_KEY, made);

  return made;
}

export function laneOpener(address: string): (path: string, protocol: string) => LaneSocket {
  const base = address.replace(/^http/u, "ws").replace(/\/$/u, "");

  return (path, protocol) => hostSocket(`${base}${path}`, protocol);
}
