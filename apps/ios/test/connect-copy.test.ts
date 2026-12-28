import { expect, it } from "vitest";
import { blockedFix } from "../src/computers/connect-copy.ts";

it("offers a pairing code only to a host that no longer knows this phone", () => {
  expect(blockedFix("unpaired", "Studio").symbol).toBe("qrcode.viewfinder");
  expect(blockedFix("other-server", "Studio")).toEqual({
    symbol: "arrow.triangle.2.circlepath",
    title: "Use the Nyte that answers",
    body: "It already knows this iPhone, so no pairing code is needed. Chats and drafts saved here stay with Studio.",
  });
});
