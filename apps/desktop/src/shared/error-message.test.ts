import { expect, test } from "vitest";
import { errorMessage } from "./error-message.ts";

test("what Electron puts in front of an error from the main process is left out", () => {
  const wrapped = "Error invoking remote method 'nyte-shell:stop-server': Error: It didn't answer.";

  expect(errorMessage(new Error(wrapped))).toBe("It didn't answer.");
  expect(errorMessage(new Error("Error: a file's own text"))).toBe("Error: a file's own text");
});
