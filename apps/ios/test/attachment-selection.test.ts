import { describe, expect, it } from "vitest";
import {
  attachmentStrip,
  indexPhotoStack,
  photosToSend,
  stagePhoto,
} from "../src/composer/attachment-selection.ts";
import { stagedMessage } from "../src/media/staged-message.ts";

describe("indexPhotoStack", () => {
  it("keeps the order of returned photos and documents, counting only photo previews for the stack", () => {
    const file = {
      kind: "file",
      name: "icon.png",
      mime: "image/png",
      size: 2,
      path: "kept",
      poster: "file:///a",
      id: "one",
    } as const;
    const restored = [
      file,
      { ...file, id: "two", mime: "text/plain" },
      { ...file, id: "three", poster: "file:///b" },
    ];
    const stack = indexPhotoStack(1, restored);
    expect(stack.count).toBe(3);
    expect(stack.indexes.get("one")).toBe(1);
    expect(stack.indexes.has("two")).toBe(false);
    expect(stack.indexes.get("three")).toBe(2);
    expect(indexPhotoStack(0, [{ ...file, poster: undefined }]).count).toBe(0);
  });
});

describe("attachmentStrip", () => {
  it("keeps the first pick ahead of later photos that finish preparing sooner", () => {
    const photos = [
      { id: "saved", source: "library-0", original: { uri: "saved" } },
      { id: "b", source: "library-2", original: { uri: "b" } },
    ];
    const pending = [{ key: "a", source: "library-1", uri: "a", earlier: new Set(["saved"]) }];
    const { order, thumbs } = attachmentStrip({ photos, pending, files: [], exporting: [] });

    expect(thumbs.map(({ key }) => key)).toEqual(["saved", "a", "b"]);
    expect(order.get("library-0")).toBe(1);
    expect(order.get("library-1")).toBe(2);
    expect(order.get("library-2")).toBe(3);
  });

  it("shows the saved photo once when the draft updates before the pending state clears", () => {
    const photos = [{ id: "a", source: "asset", original: { uri: "saved" } }];
    const pending = [{ key: "a", source: "asset", uri: "asset", earlier: new Set<string>() }];
    const { thumbs } = attachmentStrip({ photos, pending, files: [], exporting: [] });

    expect(thumbs).toEqual([{ key: "a", source: "asset", uri: "saved", pending: false }]);
  });
});

describe("photos to send", () => {
  it("keeps photo names, notes and uploads in pick order after a failure and a removal", () => {
    const photos = [
      {
        id: "b",
        original: { uri: "b" },
        markup: {
          drawn: { uri: "marked-b" },
          marks: [{ kind: "point" as const, number: 1, x: 0.5, y: 1, comment: "Here" }],
        },
      },
    ];
    const first = { key: "a", source: undefined, uri: "a", earlier: new Set(["removed"]) };
    const last = {
      key: "c",
      source: undefined,
      uri: "c",
      earlier: new Set(["removed", "a", "b", "failed"]),
    };
    const withLast = stagePhoto(photos, last, { uri: "c" });
    const ready = stagePhoto(withLast, first, { uri: "a" });
    const sent = stagedMessage({ text: "", files: [], photos: ready });
    expect(sent.files).toEqual([
      { kind: "local", uri: "a", name: "photo-1.jpg" },
      { kind: "local", uri: "marked-b", name: "photo-2.jpg" },
      { kind: "local", uri: "c", name: "photo-3.jpg" },
    ]);
    expect(sent.text).toContain("Annotations on photo-2.jpg");
  });

  it("uses the draft directly unless a removed thumbnail is still folding away", () => {
    const first = { id: "a", original: { uri: "a" } };
    const second = { id: "b", original: { uri: "b" } };
    const photos = [first, second];
    expect(photosToSend(photos, new Set(["a"]))).toEqual([second]);
    expect(photosToSend(photos, new Set())).toBe(photos);
  });
});
