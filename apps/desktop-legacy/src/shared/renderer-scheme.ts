import type { PackagedBuild } from "./desktop-builds.ts";

export const RENDERER_HOST = "account";

export const CANVAS_HOST = "canvas";

export const MEDIA_HOST = "media";

export const DEVELOPMENT_SCHEME = "nyte-desktop-dev";

export function rendererScheme(build: PackagedBuild | null) {
  return build?.scheme ?? DEVELOPMENT_SCHEME;
}
