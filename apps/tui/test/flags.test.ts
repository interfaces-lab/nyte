import { expect, test } from "bun:test";
import { parseFlags } from "../src/flags.ts";

test("--chat and --resume name the chat to open", () => {
  expect(parseFlags(["-c"]).target).toEqual({ kind: "latest" });
});
