import { expect, test } from "vitest";
import { takeAskedPage } from "./asked-page.ts";

function window(href: string) {
  const place = { href };
  const history = {
    state: null,
    replaceState: (_state: unknown, _unused: string, url?: string | URL | null) => {
      place.href = String(url);
    },
  };

  return { place, history };
}

test("the page Settings opened on is taken off its address, so a reload keeps the page moved to", () => {
  const { place, history } = window("http://127.0.0.1:4100/settings.html?page=server");

  expect(takeAskedPage(place, history)).toBe("server");
  expect(place.href).toBe("http://127.0.0.1:4100/settings.html");
  expect(takeAskedPage(place, history)).toBeUndefined();
});

test("a page Settings doesn't have is dropped from the address too", () => {
  const { place, history } = window("http://127.0.0.1:4100/settings.html?page=nowhere");

  expect(takeAskedPage(place, history)).toBeUndefined();
  expect(place.href).toBe("http://127.0.0.1:4100/settings.html");
});
