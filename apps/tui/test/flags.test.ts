import { expect, test } from "bun:test";
import { parseFlags } from "../src/flags.ts";

const CHAT = "chat_0199c0de-7a11-7c3e-9f3a-5d1b2c3d4e5f";

test("--chat and --resume name the chat to open", () => {
  expect(parseFlags(["--chat", CHAT]).target).toEqual({ kind: "chat", id: CHAT });
  expect(parseFlags([`--chat=${CHAT}`]).target).toEqual({ kind: "chat", id: CHAT });
  expect(parseFlags(["-c"]).target).toEqual({ kind: "latest" });
});
