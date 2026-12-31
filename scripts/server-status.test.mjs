import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";

import { probeServer, serverRows } from "./server-status.mjs";

void describe("server status probe", () => {
  void test("short-circuits to stopped without spawning nyte when no socket exists", async () => {
    const directory = mkdtempSync(join(tmpdir(), "nyte-stopped-test-"));

    try {
      const home = join(directory, "home");
      const marker = join(directory, "spawned");
      const nyte = join(directory, "nyte");

      writeFileSync(nyte, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`);
      chmodSync(nyte, 0o755);

      const status = await probeServer(home, { nyte });

      assert.equal(status.state, "stopped");
      assert.throws(() => rmSync(marker));
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  void test("reads structured status from nyte and falls back to the Unix socket", async () => {
    const directory = mkdtempSync(join(tmpdir(), "nyte-status-test-"));

    try {
      const home = join(directory, "home");
      const socket = join(home, "server", "nyte.sock");

      mkdirSync(join(home, "server"), { recursive: true });
      const listener = createServer();

      await new Promise((resolve) => listener.listen(socket, resolve));

      try {
        const nyte = join(directory, "nyte");

        writeFileSync(
          nyte,
          `#!/bin/sh\ncat <<'EOF'\n${JSON.stringify({
            state: "running",
            name: "Workstation (dev)",
            version: "dev",
            build: "abc123def456",
            this_build: "999999999999",
            engine: "connected",
            home,
            sockets: { owner: socket },
          })}\nEOF\n`,
        );
        chmodSync(nyte, 0o755);

        const rich = await probeServer(home, { nyte });

        assert.equal(rich.state, "running");
        assert.deepEqual(serverRows(rich), [
          ["Server", "Workstation (dev)"],
          ["Version", "dev (build abc123def456)"],
          ["Engine", "connected"],
          ["Home", home],
          ["Socket", socket],
        ]);

        rmSync(nyte);
        const fallback = await probeServer(home, { nyte });

        assert.equal(fallback.state, "running");
        assert.deepEqual(serverRows(fallback), [
          ["Server", "running"],
          ["Home", home],
          ["Socket", socket],
        ]);
      } finally {
        await new Promise((resolve) => listener.close(resolve));
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
