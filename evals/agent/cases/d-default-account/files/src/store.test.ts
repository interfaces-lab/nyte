import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { addAccount, readAccounts, selectAccount } from "./store.ts";

beforeEach(() => {
  process.env.NYTE_HOME = mkdtempSync(join(tmpdir(), "accounts-"));
});

test("a new account becomes the one in use", () => {
  addAccount("openai-codex", "Work", "k1");
  const second = addAccount("openai-codex", "Personal", "k2");
  assert.equal(readAccounts("openai-codex").active, second);
});

test("an unknown account is refused", () => {
  assert.throws(() => selectAccount("anthropic", "nobody"));
});
