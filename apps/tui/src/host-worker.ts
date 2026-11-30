import { runHost } from "@nyte-ai/host/runtime";
import { imageRuntimeOptions } from "./image-runtime.ts";

await runHost({ images: imageRuntimeOptions() });
