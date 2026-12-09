import { afterAll, beforeAll, test } from "bun:test";
import { INTERACTIONS } from "./interactions.ts";
import { play } from "./qa.ts";
import { startStack } from "./stack.ts";
import type { Stack } from "./stack.ts";

const START_MS = 180_000;
const PLAY_MS = 60_000;

let stack: Stack;

beforeAll(async () => {
  stack = await startStack();
}, START_MS);

afterAll(async () => {
  await stack.stop();
});

for (const interaction of INTERACTIONS) {
  test(interaction.name, () => play(stack, interaction), PLAY_MS);
}
