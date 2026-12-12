import { describe, expect, it } from "vitest";
import { chatFrame } from "../src/computers/chat-frame.ts";

function clock() {
  const callbacks = new Map<number, () => void>();
  let next = 0;
  return {
    schedule: (callback: () => void) => {
      const id = next++;
      callbacks.set(id, callback);
      return id;
    },
    cancel: (id: number) => {
      callbacks.delete(id);
    },
    count: () => callbacks.size,
    tick() {
      const current = Array.from(callbacks.values());
      callbacks.clear();
      current.forEach((callback) => callback());
    },
  };
}

describe("publishing chat snapshots", () => {
  it("applies all text while publishing only the newest state on each frame", () => {
    const frames = clock();
    const shown: string[] = [];
    let current = "";
    const frame = chatFrame(() => shown.push(current), frames.schedule, frames.cancel);
    for (const token of ["One", " two", " three"]) {
      current += token;
      frame.notify(true);
    }
    expect(frames.count()).toBe(1);
    expect(shown).toEqual([]);
    frames.tick();
    expect(shown).toEqual(["One two three"]);
  });

  it("publishes decisions and completion immediately and cancels obsolete draws", () => {
    const frames = clock();
    let current = "partial";
    const shown: string[] = [];
    const frame = chatFrame(() => shown.push(current), frames.schedule, frames.cancel);
    frame.notify(true);
    current = "needs approval";
    frame.notify(false);
    expect(shown).toEqual(["needs approval"]);
    current = "resumed";
    frame.notify(true);
    current = "finished";
    frame.notify(false);
    frames.tick();
    expect(shown).toEqual(["needs approval", "finished"]);
  });

  it("keeps changes made during publication and discards pending work on unsubscribe", () => {
    const frames = clock();
    let draws = 0;
    const frame = chatFrame(
      () => {
        draws++;
        if (draws === 1) frame.notify(true);
      },
      frames.schedule,
      frames.cancel,
    );
    frame.notify(true);
    frames.tick();
    expect(frames.count()).toBe(1);
    frames.tick();
    expect(draws).toBe(2);
    frame.notify(true);
    frame.clear();
    frames.tick();
    expect(draws).toBe(2);
  });
});
