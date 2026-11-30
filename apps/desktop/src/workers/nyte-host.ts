import { fileURLToPath } from "node:url";
import { runHost } from "@nyte-ai/host/runtime";

await runHost({
  images: {
    worker: new URL("./image-worker.js", import.meta.url),
    wasm: fileURLToPath(new URL("./photon_rs_bg.wasm", import.meta.url)),
  },
  usageWorker: new URL("./usage-worker.js", import.meta.url),
});
