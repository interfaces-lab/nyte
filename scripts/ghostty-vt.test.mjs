import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import pin from "../server/scripts/ghostty-vt.json" with { type: "json" };

const framework = new URL(
  "../apps/ios/modules/nyte-terminal/ios/Vendor/GhosttyVt.xcframework/",
  import.meta.url,
);
const fix = "Run sh apps/ios/modules/nyte-terminal/scripts/vendor-vt.sh and commit ios/Vendor.";

for (const slice of ["ios-arm64", "ios-arm64-simulator"]) {
  void test(`${slice} ships a static archive and headers at the server's Ghostty pin`, async () => {
    const dir = new URL(`${slice}/`, framework);
    const header = await readFile(new URL("Headers/ghostty/vt/version.h", dir), "utf8");
    const archive = await readFile(new URL("libghostty-vt-fat.a", dir));

    assert.ok(header.includes(`#define GHOSTTY_VT_VERSION "${pin.tag.replace(/^vt-/u, "")}"`), fix);
    assert.equal(archive.toString("ascii", 0, 8), "!<arch>\n", fix);
  });
}
