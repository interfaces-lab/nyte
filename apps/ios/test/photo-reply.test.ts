import { describe, expect, it, vi } from "vitest";
import { createPhotoReply } from "../src/composer/photo-reply.ts";

describe("marking up a copy", () => {
  it("only stages a new copy while the chat can take another attachment", async () => {
    const reply = createPhotoReply();
    const stage = vi.fn();
    const discard = vi.fn();
    const prepare = vi.fn(async () => ({ uri: "draft" }));
    await reply.addCopy(prepare, discard);
    expect(prepare).not.toHaveBeenCalled();
    const stop = reply.registerAddCopy(stage);
    expect(reply.available()).toBe(true);
    await reply.addCopy(prepare, discard);
    expect(stage).toHaveBeenCalledWith({ uri: "draft" });
    expect(discard).not.toHaveBeenCalled();
    stop();
    expect(reply.available()).toBe(false);
  });
  it("discards a late result if the composer goes away during preparation", async () => {
    const reply = createPhotoReply();
    const stage = vi.fn();
    const discard = vi.fn();
    const stop = reply.registerAddCopy(stage);
    const copying = reply.addCopy(async () => ({ uri: "late" }), discard);
    stop();
    await copying;
    expect(stage).not.toHaveBeenCalled();
    expect(discard).toHaveBeenCalledWith("late");
  });
});
