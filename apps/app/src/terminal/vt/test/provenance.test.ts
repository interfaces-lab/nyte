import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { describe, expect, test } from "vitest";

import { verifySignature } from "../scripts/signature.ts";

const wasm = await readFile(new URL("../ghostty-vt.wasm", import.meta.url));

const minisig = await readFile(new URL("../ghostty-vt.wasm.minisig", import.meta.url), "utf8");

const pin: unknown = JSON.parse(
  await readFile(new URL("../../../../../../ghostty-vt.json", import.meta.url), "utf8"),
);

const signedName = `ghostty-vt-${readTag(pin).replace(/^vt-/u, "")}.wasm`;

describe("provenance", () => {
  test("the committed wasm matches ghostty-vt.json", () => {
    expect(pin).toMatchObject({ wasmSha256: createHash("sha256").update(wasm).digest("hex") });
  });

  test("Ghostty's key signed the committed wasm", () => {
    expect(verifySignature(wasm, minisig)).toContain(`file:${signedName}`);
  });

  test("a modified byte fails verification", () => {
    const tampered = Uint8Array.from(wasm);

    tampered[tampered.length >> 1] ^= 0x01;
    expect(() => verifySignature(tampered, minisig)).toThrow("file signature does not verify");
  });

  test("a changed trusted comment fails verification", () => {
    const relabeled = minisig.replace(`file:${signedName}`, "file:other.wasm");

    expect(() => verifySignature(wasm, relabeled)).toThrow(
      "trusted comment signature does not verify",
    );
  });
});

function readTag(value: unknown) {
  if (!(value instanceof Object) || !("tag" in value) || typeof value.tag !== "string") {
    throw new Error("ghostty-vt.json has no tag");
  }

  return value.tag;
}
