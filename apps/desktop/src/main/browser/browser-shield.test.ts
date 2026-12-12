import { expect, test } from "vitest";
import { changeShield } from "./browser-shield.ts";

const on = { blockAds: true, adblockAllowedHosts: [] };

test("pausing a page allows its host, and blocking it again lifts every rule that covered it", () => {
  const paused = changeShield(on, "https://news.example.com/a", { kind: "host", block: false });

  expect(paused.adblockAllowedHosts).toEqual(["news.example.com"]);

  const covered = { ...on, adblockAllowedHosts: ["example.com", "other.org"] };

  expect(
    changeShield(covered, "https://news.example.com/", { kind: "host", block: true })
      .adblockAllowedHosts,
  ).toEqual(["other.org"]);
});

test("the everywhere switch turns the blocker off without forgetting paused hosts", () => {
  const paused = { blockAds: true, adblockAllowedHosts: ["example.com"] };

  expect(changeShield(paused, "", { kind: "everywhere", block: false })).toEqual({
    blockAds: false,
    adblockAllowedHosts: ["example.com"],
  });
});

test("a page without a host changes nothing", () => {
  expect(changeShield(on, "about:blank", { kind: "host", block: false })).toBe(on);
});
