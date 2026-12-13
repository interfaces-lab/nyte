import { createInterface } from "node:readline";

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
          serverInfo: { name: "fake", version: "1" },
          instructions: "Fake tools that echo for tests.\nPass text to echo it.",
        },
      });
      break;
    case "tools/list":
      send({
        id: message.id,
        result: {
          tools: [
            {
              name: "Echo-Back",
              description: "Echo the text back.",
              inputSchema: { type: "object", properties: { text: { type: "string" } } },
              annotations: { readOnlyHint: true },
            },
          ],
        },
      });
      break;
    case "tools/call":
      send({
        id: message.id,
        result: { content: [{ type: "text", text: `echo: ${message.params.arguments.text}` }] },
      });
      break;
    default:
      if (message.id !== undefined) {
        send({ id: message.id, error: { code: -32_601, message: "no" } });
      }
  }
});
