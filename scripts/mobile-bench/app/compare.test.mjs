import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compareTable, noiseFloors, p90 } from "./compare.ts";
import { durations } from "./timeline.ts";

const around = (middle) => Array.from({ length: 20 }, (_, i) => middle + (i % 5) * 4);
const row = (before, after, floors) =>
  compareTable(new Map([["launch", before]]), new Map([["launch", after]]), floors)
    .split("\n")
    .at(-1);

void describe("comparing two builds", () => {
  void it("calls a change only when it clears the noise", () => {
    assert.match(row(around(1000), around(700)), /\| faster \|$/u);
    assert.match(row(around(700), around(1000)), /\| slower \|$/u);
    assert.match(row(around(1000), around(1010)), /\| {2}\|$/u);
    assert.match(row(around(1000), around(700), { launch: 400 }), /\| {2}\|$/u);
  });

  void it("gives no verdict on a single launch", () => {
    assert.match(row([1000], [1]), /too few launches/u);
  });

  void it("measures the noise between two runs of one build", () => {
    const floors = noiseFloors(
      new Map([["launch", around(1000)]]),
      new Map([["launch", around(1040)]]),
    );
    assert.ok(floors.launch >= 40);
  });

  void it("reports a 90th percentile that was measured", () => {
    assert.equal(p90([1, 2, 3, 4, 5, 6, 7, 8, 9, 100]), 9);
  });
});

void describe("a launch's durations", () => {
  void it("leaves out a step that never finished", () => {
    const at = (name, ms) => ({ name, ms, pid: 1 });
    assert.deepEqual(
      [...durations([at("process", 100), at("first", 350), at("chatTap", 900)])],
      [["launch: first paint", 250]],
    );
  });
});
