import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import process from "node:process";
import { createInterface } from "node:readline";

const mode = process.argv[2];

const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

function handleInitialize(message, name) {
  send({
    id: message.id,
    result: {
      protocolVersion: message.params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name, version: "1" },
    },
  });
}

function serveReadline(name, tools, onCall) {
  createInterface({ input: process.stdin }).on("line", (line) => {
    if (line.trim() === "") return;
    const message = JSON.parse(line);

    switch (message.method) {
      case "initialize":
        handleInitialize(message, name);
        break;
      case "tools/list":
        send({ id: message.id, result: { tools } });
        break;
      case "tools/call":
        onCall(message);
        break;
      default:
        if (message.id !== undefined) {
          send({ id: message.id, error: { code: -32_601, message: "method not found" } });
        }
    }
  });
}

switch (mode) {
  case "stable": {
    process.stdout.write("starting the example server\n");
    if (process.env.BOOT_LOG) {
      appendFileSync(process.env.BOOT_LOG, `${process.pid}\n`);
    }

    serveReadline(
      "edge-stable",
      [
        {
          name: "whoami",
          description: "Return this server process PID.",
          inputSchema: { type: "object", properties: {} },
          annotations: { readOnlyHint: true },
        },
      ],
      (message) => {
        send({
          id: message.id,
          result: { content: [{ type: "text", text: String(process.pid) }] },
        });
      },
    );
    break;
  }

  case "ignore-cancel":
  case "crash-on-call": {
    serveReadline(
      "edge-crash-on-call",
      [
        {
          name: "do_work",
          description: "Exits mid-call without answering.",
          inputSchema: { type: "object", properties: {} },
        },
      ],
      () => {
        const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 60000)"], {
          stdio: "ignore",
        });
        appendFileSync(process.env.PID_FILE, `${child.pid}\n`);
        if (mode === "crash-on-call") process.exit(1);
      },
    );
    break;
  }

  default:
    process.stderr.write(`unknown mode: ${mode}\n`);
    process.exit(2);
}
