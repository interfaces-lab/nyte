import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { releaseCache } from "../src/lib/mac-release.ts";
import { plainText } from "../src/lib/plain-text.ts";

const HOUR = 60 * 60 * 1000;

const RELEASE = {
  tag_name: "v0.4.2",
  html_url: "https://github.test/notes",
  assets: [{ name: "Nyte-mac-arm64.dmg", browser_download_url: "https://github.test/nyte.dmg" }],
};

const MAC = {
  version: "v0.4.2",
  notesUrl: "https://github.test/notes",
  downloadUrl: "https://github.test/nyte.dmg",
};

await test("a GitHub request that fails keeps the release and is made again within the hour", async (t) => {
  let answer = () => Response.json(RELEASE);

  t.mock.timers.enable({ apis: ["Date"] });
  const request = t.mock.method(globalThis, "fetch", async () => answer());
  const releases = releaseCache("https://github.test/latest", HOUR, 1000);

  await releases.refresh();
  deepEqual(releases.known(), MAC);

  for (const failure of [
    () => new Response("", { status: 403 }),
    () => new Response('{"tag_name": "v0'),
    () => Promise.reject(new TypeError("fetch failed")),
  ]) {
    answer = failure;
    t.mock.timers.tick(HOUR);
    equal(await releases.refresh(), undefined);
    deepEqual(releases.known(), MAC);
    const made = request.mock.callCount();
    await releases.refresh();
    equal(request.mock.callCount(), made);
  }

  answer = () => Response.json({ ...RELEASE, tag_name: "v0.4.3", assets: [] });
  t.mock.timers.tick(HOUR / 2);
  await releases.refresh();
  equal(releases.known(), null);
});

await test("search results show the words of a page without their Markdown marks", () => {
  for (const [markdown, shown] of [
    [
      "hello `x` **b** and _it_, not snake_case or 3 * 4",
      "hello x b and it, not snake_case or 3 * 4",
    ],
    ["Run `nyte -p <PROMPT>` with `**/*.ts` \\*", "Run nyte -p <PROMPT> with **/*.ts *"],
    ['<PlatformIcon name="imac" /> macOS', "macOS"],
    ["> quoted\n> twice", "quoted twice"],
    ["| Flag | Behavior |\n| ---- | -------- |\n| `-p` | One \\| two |", "-p · One | two"],
  ]) {
    equal(plainText(markdown), shown);
  }
});
