import { deferred } from "../lib/deferred.ts";

export const imageRuntime = deferred(() => import("./image-viewer.deferred.tsx"));
