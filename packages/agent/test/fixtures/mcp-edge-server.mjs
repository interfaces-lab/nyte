import { spawn } from "node:child_process";
import { appendFileSync, closeSync, writeFileSync } from "node:fs";
import { Socket } from "node:net";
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

  case "close-stdin": {
    if (process.env.PID_FILE) {
      writeFileSync(process.env.PID_FILE, `${process.pid}\n`);
    }

    const input = new Socket({ fd: 0, readable: true, writable: false });
    const rl = createInterface({ input });

    rl.on("line", (line) => {
      if (line.trim() === "") return;
      const message = JSON.parse(line);

      if (message.method === "initialize") {
        handleInitialize(message, "edge-close-stdin");
      } else if (message.method === "tools/list") {
        rl.close();
        input.once("close", () => {
          closeSync(0);
          send({
            id: message.id,
            result: {
              tools: [
                {
                  name: "boom",
                  description: "Accepts a payload after stdin is closed.",
                  inputSchema: {
                    type: "object",
                    properties: { payload: { type: "string" } },
                  },
                },
              ],
            },
          });
        });
        input.destroy();
        setInterval(() => {}, 60_000);
      } else if (message.id !== undefined) {
        send({ id: message.id, error: { code: -32_601, message: "method not found" } });
      }
    });
    break;
  }

  case "grandchild": {
    const grandchild = spawn(process.execPath, ["-e", "setInterval(() => {}, 60000)"], {
      stdio: "inherit",
    });

    if (process.env.PID_FILE && grandchild.pid !== undefined) {
      writeFileSync(process.env.PID_FILE, `${process.pid}\n${grandchild.pid}\n`);
    }

    serveReadline(
      "edge-grandchild",
      [
        {
          name: "grandchild_pid",
          description: "Return child and grandchild PIDs.",
          inputSchema: { type: "object", properties: {} },
          annotations: { readOnlyHint: true },
        },
      ],
      (message) => {
        send({
          id: message.id,
          result: { content: [{ type: "text", text: `${process.pid} ${grandchild.pid ?? ""}` }] },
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
    process.stderr.write(`unknown mode: ${String(mode)}\n`);
    process.exit(2);
}
