import { createServer } from "node:http";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    listen: { type: "string", default: "127.0.0.1:47429" },
    slow: { type: "boolean", default: false },
  },
});
const [host, port] = values.listen.split(":");

const ANSWERS = {
  "server.version": { version: "0.4.6", protocol: 12 },
};

createServer((request, response) => {
  const method = request.url.replace("/api/", "");
  const answer = JSON.stringify(ANSWERS[method] ?? {});
  setTimeout(
    () => {
      response.setHeader("content-type", "application/json");
      response.end(answer);
    },
    values.slow ? 1000 : 0,
  );
}).listen(Number(port), host, () => console.log(`up on ${values.listen}`));
