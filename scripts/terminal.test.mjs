import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { coloredOn, createTerminal, formatRow } from "./terminal.mjs";

const ANSI = new RegExp(`${String.fromCodePoint(0x1b)}\\[[0-9;?]*[A-Za-z]`, "gu");

function bufferStream(isTTY) {
  let chunks = "";

  return {
    isTTY,
    columns: 80,
    write(chunk) {
      chunks += chunk;

      return true;
    },
    read: () => chunks,
  };
}

void describe("terminal", () => {
  void test("follows NO_COLOR, FORCE_COLOR, TERM=dumb, and CI rules", () => {
    const tty = { isTTY: true };
    const pipe = { isTTY: false };

    assert.equal(coloredOn(tty, {}), true);
    assert.equal(coloredOn(pipe, {}), false);
    assert.equal(coloredOn(tty, { CI: "true" }), true);
    assert.equal(coloredOn(tty, { NO_COLOR: "", FORCE_COLOR: "1" }), false);
    assert.equal(coloredOn(pipe, { FORCE_COLOR: "1" }), true);
    assert.equal(coloredOn(tty, { FORCE_COLOR: "0" }), false);
    assert.equal(coloredOn(tty, { FORCE_COLOR: "false" }), false);
    assert.equal(coloredOn(tty, { TERM: "dumb" }), false);
  });

  void test("formats rows and structured stderr receipts in plain and TTY modes", () => {
    assert.equal(formatRow("Home", "/tmp/nyte"), "  Home            /tmp/nyte\n");
    assert.equal(
      formatRow("Very long label!", "value"),
      "  Very long label!\n                  value\n",
    );

    const plainErr = bufferStream(false);
    const plain = createTerminal({ stderr: plainErr, env: {} });

    plain.done(
      "Desktop dev ready",
      [["Home", "/tmp/nyte"]],
      [{ label: "Start the dev server", command: "pnpm dev:server" }],
    );
    plain.note("The Nyte server is already running");
    plain.warn("The Nyte server isn't responding");
    plain.fail("Couldn't build the Nyte server");

    assert.equal(
      plainErr.read(),
      [
        "  Desktop dev ready",
        "  Home            /tmp/nyte",
        "",
        "  Start the dev server:",
        "    pnpm dev:server",
        "  The Nyte server is already running",
        "Warning: The Nyte server isn't responding",
        "Error: Couldn't build the Nyte server",
        "",
      ].join("\n"),
    );

    const ttyErr = bufferStream(true);
    const rich = createTerminal({ stderr: ttyErr, env: {} });

    rich.done(
      "Desktop dev ready",
      [["Home", "/tmp/nyte"]],
      [{ label: "Start the dev server", command: "pnpm dev:server" }],
    );
    rich.warn("The Nyte server isn't responding");
    rich.fail("Couldn't build the Nyte server");

    assert.ok(ttyErr.read().includes("\u001B[32m✓\u001B[0m"));
    assert.ok(ttyErr.read().includes("\u001B[36mpnpm dev:server\u001B[0m"));
    assert.equal(
      ttyErr.read().replaceAll(ANSI, ""),
      [
        "✓ Desktop dev ready",
        "  Home            /tmp/nyte",
        "",
        "  Start the dev server:",
        "    pnpm dev:server",
        "! The Nyte server isn't responding",
        "✗ Couldn't build the Nyte server",
        "",
      ].join("\n"),
    );
  });

  void test("spinner skips cursor escapes for fast tasks and stays plain off-TTY", () => {
    const pipeErr = bufferStream(false);
    const pipe = createTerminal({ stderr: pipeErr, env: {} });
    const pipeSpin = pipe.spinner("Building the Nyte server");

    pipeSpin.update("Starting the Nyte server");
    pipeSpin.stop();
    assert.equal(pipeErr.read(), "  Building the Nyte server…\n  Starting the Nyte server…\n");

    const ttyErr = bufferStream(true);
    const tty = createTerminal({ stderr: ttyErr, env: {} });
    const fast = tty.spinner("Quick step");

    fast.stop();
    assert.equal(ttyErr.read(), "");
  });
});
