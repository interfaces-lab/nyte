import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";

/** A region's box in CSS pixels, relative to the window. */
export interface Box {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
  readonly width: number;
  readonly height: number;
}

const WITHIN_HALF_PIXEL = 0;

/** Where `region` is drawn; fails when it is not. */
export async function box(region: Locator): Promise<Box> {
  const found = await region.boundingBox();

  if (found === null) throw new Error(`${region.toString()} is not drawn`);

  return {
    top: found.y,
    left: found.x,
    bottom: found.y + found.height,
    right: found.x + found.width,
    width: found.width,
    height: found.height,
  };
}

/** Where `region` is drawn with its margins, the room it takes from its parent. */
export async function marginBox(region: Locator): Promise<Box> {
  const drawn = await box(region);
  const margin = await region.evaluate((element) => {
    const style = getComputedStyle(element);

    return {
      top: Number.parseFloat(style.marginTop),
      left: Number.parseFloat(style.marginLeft),
      bottom: Number.parseFloat(style.marginBottom),
      right: Number.parseFloat(style.marginRight),
    };
  });
  const top = drawn.top - margin.top;
  const left = drawn.left - margin.left;
  const bottom = drawn.bottom + margin.bottom;
  const right = drawn.right + margin.right;

  return { top, left, bottom, right, width: right - left, height: bottom - top };
}

/** Expects the margin boxes of `parts` to fill `whole` along `axis` in order, each starting where the one before ends. */
export async function expectTiles(
  whole: Locator,
  parts: readonly Locator[],
  axis: "block" | "inline",
): Promise<void> {
  const [start, end] =
    axis === "block" ? (["top", "bottom"] as const) : (["left", "right"] as const);
  const outer = await box(whole);
  let edge = outer[start];

  for (const part of parts) {
    const inner = await marginBox(part);

    expect(inner[start], `${part.toString()} starts where the region before it ends`).toBeCloseTo(
      edge,
      WITHIN_HALF_PIXEL,
    );
    edge = inner[end];
  }

  expect(edge, `the last part ends at the end of ${whole.toString()}`).toBeCloseTo(
    outer[end],
    WITHIN_HALF_PIXEL,
  );
}

/** Something that can change the window's content size. */
export type Resize = (size: { readonly width: number; readonly height: number }) => Promise<void>;

/**
 * Grows the window by `amount` along `side` (shrinks it when negative), expects every region in `grows` to take the whole
 * change and every region in `fixed` to keep its size, then puts the window back. It catches a
 * flex rule applied along the wrong axis, which a tiling check passes.
 */
export async function expectGrowth(
  page: Page,
  resize: Resize,
  side: "width" | "height",
  amount: number,
  regions: { readonly grows: readonly Locator[]; readonly fixed: readonly Locator[] },
): Promise<void> {
  const all = [...regions.grows, ...regions.fixed];
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const before = await Promise.all(all.map(box));

  await resize({ ...size, [side]: size[side] + amount });
  const after = await Promise.all(all.map(box));

  await resize(size);
  all.forEach((region, index) => {
    const grows = index < regions.grows.length;
    const was = before[index]?.[side] ?? 0;
    const is = after[index]?.[side] ?? 0;

    expect(
      is - was,
      `${region.toString()} ${grows ? "takes" : "keeps out of"} the window's ${side} change`,
    ).toBeCloseTo(grows ? amount : 0, WITHIN_HALF_PIXEL);
  });
}

/** Expects every `<use>` in the window to point at a symbol the document holds, so no icon draws blank. */
export async function expectIconsResolve(page: Page): Promise<void> {
  const missing = await page.evaluate(() =>
    [...document.querySelectorAll("use")]
      .map((use) => use.getAttribute("href") ?? "")
      .filter((href) => href.startsWith("#") && document.getElementById(href.slice(1)) === null),
  );

  expect(missing, "icons whose symbol is missing").toEqual([]);
}

/** Expects nothing to push the window's document past its edges. */
export async function expectNoOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;

    return { x: root.scrollWidth - root.clientWidth, y: root.scrollHeight - root.clientHeight };
  });

  expect(overflow, "the document's overflow past the window").toEqual({ x: 0, y: 0 });
}
