import { ServerError } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { errorMessage } from "./error-message.ts";

test("what Electron puts in front of an error from the main process is left out", () => {
  const wrapped = "Error invoking remote method 'nyte-shell:stop-server': Error: It didn't answer.";

  expect(errorMessage(new Error(wrapped))).toBe("It didn't answer.");
  expect(errorMessage(new Error("Error: a file's own text"))).toBe("Error: a file's own text");
});

const CHAT = "chat_e512c10d-6aef-4d0c-9d11-0a4f7a1f3c2b";

test.each([
  [
    new ServerError("conflict", `chat ${CHAT} has a run going; compact once it has finished`),
    "The agent is still working. Stop it, or try again once it is done.",
  ],
  [
    new ServerError("conflict", `the ID ${CHAT} is already used for a chat with another folder`),
    "It has changed since. Try again.",
  ],
  [new ServerError("not_found", `chat ${CHAT} doesn't exist`), "It no longer exists."],
  [
    new ServerError("bad_request", "chats.send: the message is empty; give text, files or both"),
    "The server refused this.",
  ],
])("a refusal that names an ID or a method reads in plain words: %s", (cause, shown) => {
  expect(errorMessage(cause)).toBe(shown);
});

test("a refusal without them keeps the server's own words, and so does any other error", () => {
  const plain = "Only the newest run of a chat can be tried again, once it has failed.";

  expect(errorMessage(new ServerError("conflict", plain))).toBe(plain);
  expect(errorMessage(new Error(`${CHAT} isn't a file`))).toBe(`${CHAT} isn't a file`);
});
