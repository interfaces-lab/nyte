import { describe, expect, it, vi } from "vitest";
import {
  attachmentStrip,
  selectionRoom,
  stagePhoto,
  toggleSource,
} from "../src/composer/attachment-selection.ts";
import { createPhotoQueue } from "../src/composer/photo-queue.ts";
import type { PreparedImage } from "../src/media/attachments.ts";
import { stagedMessage } from "../src/media/staged-message.ts";
import type { StagedPhoto } from "../src/media/staged-photos.ts";

describe("photo preparation", () => {
  it("appends later picks to an already prepared draft even when a previous pick was removed", async () => {
    const queue = createPhotoQueue(vi.fn());
    let photos: readonly StagedPhoto[] = [];
    for (const key of ["a", "b", "c", "d"]) {
      const ready = await queue.add(key, photos, {
        kind: "library",
        uri: key,
        prepare: async () => ({ uri: key }),
      });
      if (ready.kind !== "ready") throw new Error("Expected a prepared photo.");
      photos = stagePhoto(photos, ready.pick, ready.original);
      if (key === "c") photos = photos.filter((photo) => photo.id !== "b");
    }
    expect(photos.map((photo) => photo.id)).toEqual(["a", "c", "d"]);
  });

  it("starts two at a time and keeps tap order through preparation, the strip and send", async () => {
    const discard = vi.fn();
    const queue = createPhotoQueue(discard);
    const started: string[] = [];
    let photos: readonly StagedPhoto[] = [{ id: "saved", original: { uri: "draft" } }];
    const pick = (key: string) => {
      const task = Promise.withResolvers<PreparedImage>();
      const done = queue
        .add(key, photos, {
          kind: "library",
          uri: key,
          prepare: () => {
            started.push(key);
            return task.promise;
          },
        })
        .then((result) => {
          if (result.kind !== "ready") throw new Error("Expected a prepared photo.");
          photos = stagePhoto(photos, result.pick, result.original);
        });
      return { finish: () => task.resolve({ uri: key }), done };
    };
    const a = pick("a");
    const b = pick("b");
    const c = pick("c");
    const selection = () => ({ photos, pending: queue.pending(), files: [], exporting: [] });

    expect(started).toEqual(["a", "b"]);
    expect(selectionRoom(selection())).toBe(6);
    expect(toggleSource("c", selection())).toEqual({ kind: "ignored", reason: "pending" });
    b.finish();
    await b.done;
    expect(started).toEqual(["a", "b", "c"]);
    c.finish();
    await c.done;
    const strip = attachmentStrip(selection());
    expect(strip.thumbs.map(({ key }) => key)).toEqual(["saved", "a", "b", "c"]);
    expect([...strip.order.values()]).toEqual([2, 3, 4]);
    expect(strip.thumbs.map(({ pending }) => pending)).toEqual([false, true, false, false]);
    a.finish();
    await a.done;
    expect(queue.pending()).toEqual([]);
    expect(stagedMessage({ photos, text: "", files: [] }).files).toEqual([
      { kind: "local", name: "photo-1.jpg", uri: "draft" },
      { kind: "local", name: "photo-2.jpg", uri: "a" },
      { kind: "local", name: "photo-3.jpg", uri: "b" },
      { kind: "local", name: "photo-4.jpg", uri: "c" },
    ]);
    expect(discard).not.toHaveBeenCalled();
  });

  it("skips canceled queued inputs and discards files from canceled and failed picks once", async () => {
    const discarded: string[] = [];
    const queue = createPhotoQueue((uri) => discarded.push(uri));
    const first = Promise.withResolvers<PreparedImage>();
    const second = Promise.withResolvers<PreparedImage>();
    const a = queue.add("a", [], { kind: "file", uri: "drop", prepare: () => first.promise });
    const b = queue.add("b", [], { kind: "file", uri: "file", prepare: () => second.promise });
    const skipped = vi.fn(async () => ({ uri: "unexpected" }));
    const c = queue.add("c", [], { kind: "file", uri: "paste", prepare: skipped });
    const next = vi.fn(async () => ({ uri: "kept" }));
    const d = queue.add("d", [], { kind: "library", uri: "asset", prepare: next });

    expect(queue.cancel("a")).toBe(true);
    expect(queue.cancel("c")).toBe(true);
    expect(await c).toEqual({ kind: "canceled" });
    expect(skipped).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
    second.reject(new Error("Unreadable photo"));
    expect(await b).toMatchObject({ kind: "failed" });
    expect(await d).toMatchObject({ kind: "ready", original: { uri: "kept" } });
    first.resolve({ uri: "canceled-copy" });
    expect(await a).toEqual({ kind: "canceled" });
    expect(discarded).toEqual(["paste", "file", "drop", "canceled-copy"]);
    expect(queue.pending()).toEqual([]);
  });

  it("keeps the camera image without decoding it again and skips a canceled library asset", async () => {
    const discarded: string[] = [];
    const queue = createPhotoQueue((uri) => discarded.push(uri));
    const camera = await queue.add("a", [], { kind: "prepared", uri: "captured" });
    expect(camera).toMatchObject({ kind: "ready", original: { uri: "captured" } });
    const pending = queue.add("b", [], {
      kind: "library",
      uri: "asset",
      prepare: async () => ({ uri: "copy" }),
    });
    queue.cancel("b");
    expect(await pending).toEqual({ kind: "canceled" });
    expect(discarded).toEqual(["copy"]);
  });
});
