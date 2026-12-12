import { create, props } from "@stylexjs/stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import type { ReactElement } from "react";
import { BlobImage } from "../user-message-text.tsx";
import type { ToolFile } from "../work-to-messages.ts";
import type { ToolMessage } from "./tool-words.ts";

const styles = create({
  images: {
    display: "flex",
    flexWrap: "wrap",
    gap: space.s1,
    minWidth: 0,
    paddingBlock: space.s1,
  },
});

/** The images a settled call returned, which the model saw with its result. */
export function toolImages(message: ToolMessage): readonly ToolFile[] {
  const state = message.state;

  if (state.phase !== "settled" || state.outcome.kind !== "ok") return [];

  return state.outcome.content.flatMap((content) =>
    content.kind === "file" && content.mime.startsWith("image/") ? [content] : [],
  );
}

export function ToolImages({
  images,
}: {
  readonly images: readonly ToolFile[];
}): ReactElement | null {
  if (images.length === 0) return null;

  return (
    <div {...props(styles.images)}>
      {images.map((image) => (
        <BlobImage key={image.path} file={image} compact />
      ))}
    </div>
  );
}
