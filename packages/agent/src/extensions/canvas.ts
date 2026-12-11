import type { ApiJSONObject, Extension } from "@nyte-ai/sdk/server";

const str = { type: "string" };
const RENDER_INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["title", "source"],
  properties: {
    title: { ...str, minLength: 1, description: "Shown above the canvas." },
    source: { ...str, description: "main.tsx, the entry module." },
    files: { type: "object", additionalProperties: str, description: "Other modules by path." },
    height: { type: "integer", minimum: 80, maximum: 2000 },
    canvas: { ...str, description: "A canvas to replace in place." },
  },
};

function parseRenderInput(input: ApiJSONObject) {
  const fail = () => new Error("The input doesn't fit canvas_render.");
  const { title, source, files: raw, height, canvas } = input;
  if (Object.keys(input).some((k) => !Object.hasOwn(RENDER_INPUT.properties, k))) throw fail();
  if (typeof title !== "string" || title === "" || typeof source !== "string") throw fail();
  if (canvas !== undefined && typeof canvas !== "string") throw fail();
  if (height !== undefined) {
    if (typeof height !== "number" || !Number.isInteger(height)) throw fail();
    if (height < 80 || height > 2000) throw fail();
  }
  if (raw === undefined) return { title, source, height, canvas };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw fail();
  const files: Record<string, string> = {};
  for (const [path, code] of Object.entries(raw)) {
    if (typeof code !== "string") throw fail();
    files[path] = code;
  }
  return { title, source, files, height, canvas };
}

export const canvasExtension = (): Extension => ({
  manifest: {
    name: "canvas",
    title: "Canvas",
    description: "Lets agents draw charts, tables and diagrams in the owner's window.",
    tools: [
      {
        name: "canvas_render",
        title: "Canvas",
        kind: "render",
        subject: "title",
        description:
          "Show the owner a chart, table, dashboard or diagram inline in the chat. source is a TSX module whose default export is a React component; split a large one into files, imported as ./path. Answers with the canvas's ID, to replace it in place later with canvas, and with what failed to compile or render, which you should fix.",
        input: RENDER_INPUT,
      },
    ],
  },
  async tool({ chat, run, call, input }, { server, signal }) {
    const args = { chat, run, call, ...parseRenderInput(input) };
    const { canvas, errors } = await server.call("canvas.render", args, { signal });
    return errors !== undefined && errors.length > 0
      ? { output: `Canvas ${canvas} failed:\n${errors.join("\n")}`, outcome: "error" }
      : { output: `Drew canvas ${canvas}.` };
  },
});
