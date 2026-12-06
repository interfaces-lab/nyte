import { expect, test } from "bun:test";
import { CliError } from "../src/cli/errors.ts";
import { parseFlags } from "../src/flags.ts";

const CHAT = "chat_0199c0de-7a11-7c3e-9f3a-5d1b2c3d4e5f";

function refusal(args: readonly string[]): string {
  try {
    parseFlags(args);
  } catch (cause) {
    if (cause instanceof CliError) return `${cause.reason}: ${cause.message}`;

    throw cause;
  }

  return "accepted";
}

test("bare nyte opens a new chat", () => {
  expect(parseFlags([])).toMatchObject({ target: { kind: "new" }, print: false, prompt: [] });
});

test("--chat and --resume name the chat to open", () => {
  expect(parseFlags(["--chat", CHAT]).target).toEqual({ kind: "chat", id: CHAT });
  expect(parseFlags([`--chat=${CHAT}`]).target).toEqual({ kind: "chat", id: CHAT });
  expect(parseFlags(["-c"]).target).toEqual({ kind: "latest" });
});

test("--model splits at the first slash, so a model's own ID may hold more", () => {
  expect(
    parseFlags(["--model", "openrouter/anthropic/claude-opus-5", "--thinking", "high"]),
  ).toMatchObject({
    model: { provider: "openrouter", id: "anthropic/claude-opus-5" },
    thinking: "high",
  });
});

test("print mode takes the prompt as its arguments", () => {
  expect(parseFlags(["-p", "--json", "run", "the tests"])).toMatchObject({
    print: true,
    json: true,
    prompt: ["run", "the tests"],
  });
});

test.each([
  [["--chat", "abc"], "invalid_arguments: --chat takes a chat's ID, which reads chat_ and a UUID."],
  [["--chat", CHAT, "--resume"], "invalid_arguments: Use either --chat <CHAT_ID> or --resume."],
  [["hello"], "invalid_arguments: A prompt on the command line needs --print."],
  [["--json"], "invalid_arguments: --json and --queue need --print."],
  [
    ["--model", "opus"],
    "invalid_arguments: --model takes a provider and a model, as in anthropic/claude-opus-5-5.",
  ],
  [
    ["--thinking", "loud"],
    "invalid_arguments: --thinking takes off, minimal, low, medium, high, xhigh, max.",
  ],
  [
    ["--resume", "--model", "a/b"],
    "invalid_arguments: --model and --thinking start a new chat, so they can't go with --chat or --resume.",
  ],
  [
    ["--home", "/x", "--host-url", "https://a.ts.net"],
    "invalid_arguments: Use either --home or --host-url.",
  ],
  [
    ["--host-url", "nope"],
    "invalid_arguments: --host-url takes the server's address on your tailnet, such as https://nyte.example.ts.net.",
  ],
  [["--chta", CHAT], "unknown_option: Unknown option --chta for nyte. Did you mean --chat?"],
])("%j is refused", (args, message) => {
  expect(refusal(args)).toBe(message);
});
