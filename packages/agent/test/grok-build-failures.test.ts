import { describe, expect, test } from "vitest";
import { RpcError } from "../src/agents/rpc-process.ts";
import {
  runResultFailure,
  transportWatch,
  workerFailure,
} from "../src/harness/grok-build-failures.ts";
import { RunFailure } from "../src/run-failure.ts";

const failureKind = (error: Error): string | undefined =>
  error instanceof RunFailure ? error.failure : undefined;
const refused = (data: unknown): RpcError => new RpcError("send", -32_000, "refused", data);

describe("runResultFailure", () => {
  test("a run's error code tells a spent plan from an unclassified error", () => {
    expect(
      failureKind(runResultFailure({ error: { message: "Out", code: "PRO_USER_USAGE_LIMIT" } })),
    ).toBe("quota");
    expect(
      failureKind(runResultFailure({ error: { message: "Pay", code: "plan_required" } })),
    ).toBe("quota");
    expect(
      runResultFailure({ error: { message: "Tool loop", code: "run_limit_reached" } }).message,
    ).toBe("Grok Build ended the turn with an error: Tool loop");
  });
});

describe("workerFailure", () => {
  test("an SDK error and its causes are told apart by name, status and code", () => {
    expect(
      failureKind(workerFailure(refused({ name: "CursorSdkError", message: "No", status: 401 }))),
    ).toBe("auth");
    expect(failureKind(workerFailure(refused({ name: "RateLimitError", message: "Wait" })))).toBe(
      "rate_limit",
    );
    expect(
      failureKind(
        workerFailure(
          refused({
            name: "UnknownAgentError",
            message: "The run failed.",
            cause: { name: "ConnectError", message: "[unavailable] socket hang up" },
          }),
        ),
      ),
    ).toBe("network");
    expect(
      failureKind(workerFailure(refused({ name: "CursorSdkError", message: "Busy", status: 529 }))),
    ).toBe("overloaded");
    expect(
      workerFailure(refused({ name: "AgentNotFoundError", message: "Gone" })),
    ).not.toBeInstanceOf(RunFailure);
    const gone = new Error("Grok Build exited with code 1 before it was done.");

    expect(workerFailure(gone)).toBe(gone);
  });
});

describe("transportWatch", () => {
  test("a message that is only a transport error is one; one that explains it isn't", () => {
    const dump = transportWatch();

    dump.push("Error: ConnectError: [unavailable] upstream\n    at stream (x.js:1:1)");
    expect(dump.failure()).toBe("Error: ConnectError: [unavailable] upstream");
    const explained = transportWatch();

    explained.push("The tool said:\nError: ConnectError: [unavailable] upstream");
    expect(explained.failure()).toBeUndefined();
  });
});
