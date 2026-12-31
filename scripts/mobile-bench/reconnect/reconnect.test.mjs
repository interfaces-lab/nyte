import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { returnTable } from "./report.ts";
import { recoveredSince, savedRecoveries } from "./saved-recoveries.ts";

const entry = (at, steps, more = {}) => ({
  at,
  reason: "foreground",
  awayMs: 20_000,
  steps,
  dials: 0,
  shown: [],
  ...more,
});

function saved(recoveries) {
  const text = Buffer.from(JSON.stringify(recoveries));
  const varint = (value) =>
    value < 128 ? [value] : [(value & 127) | 128, ...varint(Math.floor(value / 128))];
  const value = Buffer.concat([Buffer.from(varint(text.length)), text]);

  return Buffer.concat([Buffer.from("\nrecoveries"), Buffer.from(varint(value.length)), value]);
}

void describe("the recovery log on the phone", () => {
  void it("is read past the older values MMKV leaves in its file", () => {
    const old = [entry(1, {})];
    const now = [...old, entry(2, { heard: 300 })];
    assert.deepEqual(savedRecoveries(Buffer.concat([saved(old), saved(now)])), now);
    assert.deepEqual(savedRecoveries(Buffer.concat([saved(now), saved(old)])), now);
  });
});

void describe("a return to the app", () => {
  void it("is timed from its start when iOS brings the app forward twice", () => {
    const twice = [
      entry(500, { heard: 9 }),
      entry(1000, { dial: 100 }, { dials: 1, shown: [{ label: "Connecting", ms: 50 }] }),
      entry(1400, { dial: 20, heard: 80 }, { dials: 1, shown: [{ label: "Connecting", ms: 10 }] }),
      entry(9000, { heard: 1 }),
    ];
    assert.deepEqual(recoveredSince(twice, 900, "foreground"), {
      ...twice[1],
      steps: { dial: 100, heard: 480 },
      dials: 2,
      shown: [
        { label: "Connecting", ms: 50 },
        { label: "Connecting", ms: 410 },
      ],
    });
  });

  void it("isn't mistaken for a cold start or an earlier return", () => {
    const earlier = [entry(1000, { heard: 5 })];
    assert.equal(recoveredSince(earlier, 900, "launch"), undefined);
    assert.equal(recoveredSince(earlier, 1001, "foreground"), undefined);
  });
});

void describe("the table of returns", () => {
  void it("has a line per group, with the worst return and what the app said", () => {
    const one = (connectMs, dials, words = []) => ({ group: "away 20 s", connectMs, dials, words });
    assert.match(
      returnTable([one(100, 1), one(200, 1), one(900, 2, ["Connecting at 0.5 s"])]),
      /\| away 20 s \| 3 \| 200 \| \d+ \| 900 \| 1 \| Connecting at 0\.5 s \|$/u,
    );
  });
});
