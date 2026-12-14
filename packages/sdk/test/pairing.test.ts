import { expect, test } from "vitest";
import { followServer, parsePairingLink, requestPairing } from "../src/connect/index.ts";
import type { AskToPair } from "../src/connect/index.ts";
import { ServerError } from "../src/server/client.ts";

const LINK =
  "nyte://pair?address=https%3A%2F%2Fstudio.tail4e2a.ts.net&name=studio&server=srv_7f3c9a&token=t0k3n";

test("a pairing link names the server to save and the token", () => {
  expect(parsePairingLink(`  ${LINK}\n`)).toEqual({
    host: { id: "srv_7f3c9a", name: "studio", address: "https://studio.tail4e2a.ts.net" },
    token: "t0k3n",
  });
});

test("a link without its server, token or https address is refused in words", () => {
  expect(() => parsePairingLink("https://example.com")).toThrow("That isn't a Nyte pairing link.");
  expect(() => parsePairingLink(LINK.replace("&token=t0k3n", ""))).toThrow("incomplete");
  expect(() => parsePairingLink(LINK.replace("https%3A", "http%3A"))).toThrow(
    "no Tailscale address",
  );
});

test("a saved server follows the name and the address its server says it has now", () => {
  const saved = { id: "srv_7f3c9a", name: "studio", address: "https://nyte.tail4e2a.ts.net" };
  const moved = { name: "Studio (dev)", address: "https://studio-nyte-dev.tail4e2a.ts.net" };

  expect(followServer(saved, moved)).toEqual({ id: saved.id, ...moved });
  expect(followServer(saved, { name: "Den" })).toEqual({ ...saved, name: "Den" });
  expect(followServer(saved, { name: saved.name, address: saved.address })).toBe(saved);
});

function asking(
  ...states: readonly (
    | { state: "waiting"; code: string }
    | { state: "paired" | "rejected" | "closed" }
  )[]
): AskToPair {
  return async function* ask() {
    for (const state of states) yield state;
  };
}

test("the code shows while the owner decides, and the answer ends it", async () => {
  const codes: string[] = [];
  const outcome = await requestPairing(
    asking({ state: "waiting", code: "482913" }, { state: "paired" }),
    {
      token: "t0k3n",
      name: "Aria's MacBook Air",
      signal: new AbortController().signal,
      onCode: (code) => codes.push(code),
    },
  );

  expect(codes).toEqual(["482913"]);
  expect(outcome).toEqual({ kind: "paired" });
});

test("a link the server refuses is denied in the server's words", async () => {
  // eslint-disable-next-line require-yield -- refuses before it would answer
  const refused: AskToPair = async function* () {
    throw new ServerError("denied", "This pairing link isn't the server's open one.");
  };

  await expect(
    requestPairing(refused, {
      token: "t",
      name: "Mac",
      signal: new AbortController().signal,
      onCode: () => undefined,
    }),
  ).resolves.toEqual({ kind: "denied", message: "This pairing link isn't the server's open one." });
});

test("cancelling while waiting ends it as cancelled", async () => {
  const cancel = new AbortController();
  const waiting: AskToPair = async function* (_params, signal) {
    yield { state: "waiting", code: "111222" };
    if (!signal.aborted) await new Promise((resolve) => signal.addEventListener("abort", resolve));
  };
  const outcome = requestPairing(waiting, {
    token: "t",
    name: "Mac",
    signal: cancel.signal,
    onCode: () => cancel.abort(),
  });

  await expect(outcome).resolves.toEqual({ kind: "cancelled" });
});

test("already-aborted signal returns cancelled without calling ask", async () => {
  const cancel = new AbortController();

  cancel.abort();
  let called = false;
  // eslint-disable-next-line require-yield -- should not be called
  const ask: AskToPair = async function* () {
    called = true;
  };

  await expect(
    requestPairing(ask, {
      token: "t",
      name: "Mac",
      signal: cancel.signal,
      onCode: () => undefined,
    }),
  ).resolves.toEqual({ kind: "cancelled" });
  expect(called).toBe(false);
});
