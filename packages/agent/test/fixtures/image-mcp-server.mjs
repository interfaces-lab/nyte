import { createInterface } from "node:readline";

const SHOT =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);

  switch (message.method) {
    case "initialize":
      send({
        id: message.id,
        result: {
          protocolVersion: message.params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "shots", version: "1" },
        },
      });
      break;
    case "tools/list":
      send({
        id: message.id,
        result: {
          tools: [
            {
              name: "screenshot",
              description: "Take a screenshot.",
              inputSchema: { type: "object", properties: {} },
            },
          ],
        },
      });
      break;
    case "tools/call":
      send({
        id: message.id,
        result: {
          content: [
            { type: "text", text: "Took it." },
            { type: "image", data: SHOT, mimeType: "image/png" },
          ],
        },
      });
      break;
    default:
      if (message.id !== undefined) {
        send({ id: message.id, error: { code: -32_601, message: "no" } });
      }
  }
});
