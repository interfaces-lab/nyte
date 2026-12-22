import { createIsomorphicFn } from "@tanstack/react-start";
import type { TwinFrames, TwinScene } from "../twin";

const frames = createIsomorphicFn()
  .server((): Readonly<Record<string, TwinFrames>> =>
    import.meta.glob<TwinFrames>(
      "/public/landing/twin/frames/{hero,hero-phone,wall,bento-steer,bento-phone,bento-changes,bento-browser,bento-tui,bento-subagents}.json",
      { eager: true, import: "default" },
    ),
  )
  .client((): Readonly<Record<string, TwinFrames>> => ({}));

/** A scene's frames file on the server, and `undefined` on the client. */
export function sceneFrames(scene: TwinScene): TwinFrames | undefined {
  return frames()[`/public/landing/twin/frames/${scene}.json`];
}

/** Every frames file this page reads, for {@linkcode TwinDefs}, on the server; none on the client. */
export function pageFrames(): readonly TwinFrames[] {
  return Object.values(frames());
}
