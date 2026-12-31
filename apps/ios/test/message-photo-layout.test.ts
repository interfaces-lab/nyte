import { describe, expect, it } from "vitest";
import {
  attachmentGroups,
  photoLayout,
  refusedUploadLabel,
} from "../src/chat/message-photo-layout.ts";

describe("attachment groups", () => {
  it("uses file names before upload and server types after upload, keeping photo order", () => {
    const picked = {
      kind: "local",
      id: "1",
      uri: "file:///Photo.png",
      name: "photo-1.PNG",
    } as const;
    const sent = {
      kind: "uploaded",
      file: { name: "a", path: "/a", mime: "image/png", size: 300 },
    } as const;
    const doc = { ...picked, id: "2", name: "notes.pdf" };
    expect(attachmentGroups([sent, picked, doc, picked])).toEqual([
      { kind: "photos", start: 0, count: 2 },
      { kind: "file", start: 2 },
      { kind: "photos", start: 3, count: 1 },
    ]);
    expect(refusedUploadLabel([sent, picked, doc])).toBe("Photo 2 failed");
    expect(refusedUploadLabel([sent, doc, picked])).toBe("notes.pdf failed");
    expect(refusedUploadLabel([sent])).toBeUndefined();
  });

  it("keeps file order and distinct positions for repeated attachments", () => {
    const photo = { mime: "image/jpeg", name: "a.jpg", path: "/a", size: 10 };
    const pdf = { mime: "application/pdf", name: "b.pdf", path: "/b", size: 30 };
    expect(
      attachmentGroups(
        [photo, photo, pdf, photo, pdf].map((file) => ({ kind: "uploaded" as const, file })),
      ),
    ).toEqual([
      { kind: "photos", start: 0, count: 2 },
      { kind: "file", start: 2 },
      { kind: "photos", start: 3, count: 1 },
      { kind: "file", start: 4 },
    ]);
  });
});

describe("message photo layout", () => {
  it("fits individual portraits and landscapes into the bubble", () => {
    expect(photoLayout(1, 280, 4, 0.5)).toMatchObject({ width: 180, height: 360 });
    expect(photoLayout(1, 280, 4, 2)).toMatchObject({ width: 280, height: 140 });
  });

  it("pairs the leading photo with a stack of two", () => {
    expect(photoLayout(3, 304, 4, undefined).tiles).toEqual([
      { x: 0, y: 0, width: 150, height: 304 },
      { x: 154, y: 0, width: 150, height: 150 },
      { x: 154, y: 154, width: 150, height: 150 },
    ]);
  });

  it("reserves space for every photo while loading without a partial last row", () => {
    for (const width of [233, 298, 314.5]) {
      for (let count = 2; count <= 10; count++) {
        const layout = photoLayout(count, width, 4, undefined);
        expect(layout).toEqual(photoLayout(count, width, 4, 1.7));
        expect(layout.tiles).toHaveLength(count);
        expect(layout.width).toBe(width);
        for (const [index, tile] of layout.tiles.entries()) {
          expect(Math.min(tile.width, tile.height)).toBeGreaterThanOrEqual(44);
          expect(tile.x + tile.width).toBeLessThanOrEqual(width + 0.001);
          expect(tile.y + tile.height).toBeLessThanOrEqual(layout.height + 0.001);
          for (const other of layout.tiles.slice(0, index)) {
            expect(other.x + other.width < tile.x || other.y + other.height < tile.y).toBe(true);
          }
        }
        const last = layout.tiles.at(-1);
        expect(last && last.x + last.width).toBeCloseTo(width);
        expect(last && last.y + last.height).toBeCloseTo(layout.height);
      }
    }
  });
});
