import { create, props } from "@stylexjs/stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import type { ReactElement } from "react";
import { BlobImage } from "../user-message-text.tsx";
import type { StoreFile } from "@nyte-ai/sdk/server";

const styles = create({
  images: {
    display: "flex",
    flexWrap: "wrap",
    gap: space.s1,
    minWidth: 0,
    paddingBlock: space.s1,
  },
});

/** The images a tool call returned, as a row of small previews. Renders nothing when there are none. */
export function ToolImages({
  images,
}: {
  readonly images: readonly StoreFile[];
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
