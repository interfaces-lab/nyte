import { createMMKV } from "react-native-mmkv";
import type { LaneSocket } from "@nyte-ai/sdk/server/terminal";
import { hostSocket } from "../computers/tailnet.ts";

const store = createMMKV({ id: "nyte.terminal" });
const CLIENT_KEY = "client";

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
