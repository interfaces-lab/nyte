import type {
  HostsBridge,
  LandEnd,
  MoveChatEnd,
  PairingEnd,
} from "../src/shared/hosts-contract.ts";

export interface Asked {
  readonly what: string;
  readonly input: unknown;
}

export function fakeBridge(asked: Asked[], change: Partial<HostsBridge> = {}): HostsBridge {
  const tell =
    <T>(what: string, answer: T) =>
    (...input: unknown[]): Promise<T> => {
      asked.push({ what, input: input.length === 1 ? input[0] : input });

      return Promise.resolve(answer);
    };

  return {
    current: null,
    preferences: null,
    sharePreference: () => undefined,
    onPreference: () => () => undefined,
    list: () => Promise.resolve([{ id: "air", name: "Air" }]),
    onChange: () => () => undefined,
    show: tell("show", undefined),
    pair: tell<PairingEnd>("pair", { kind: "paired", host: { id: "air", name: "Air" } }),
    onPairing: () => () => undefined,
    cancelPairing: () => void asked.push({ what: "cancel", input: undefined }),
    remove: tell("remove", undefined),
    changesHere: () => Promise.resolve(null),
    bring: tell("bring", { folder: "/w", left: [] }),
    moveChat: tell<MoveChatEnd>("move", { kind: "moved", chat: "chat_there", left: [] }),
    clone: tell("clone", undefined),
    land: tell<LandEnd>("land", { kind: "no-project", remote: "git@example.com:o/r.git" }),
    apply: tell("apply", { kind: "applied", files: ["a.txt"] }),
    ...change,
  };
}
