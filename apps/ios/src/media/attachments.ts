import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Image } from "react-native";
import { nyteAttach } from "../../modules/nyte-attach/src/nyte-attach.ts";

const LONGEST_EDGE_PX = 1568;

const COMPRESS = 0.8;

/** A draft-owned photo ready to send. */
export interface PreparedImage {
  readonly uri: string;
}

/** Prepare the upload in its final folder, using Expo for sources ImageIO cannot open. */
export async function prepareImage(source: string): Promise<PreparedImage> {
  const uri = source.startsWith("/") ? `file://${source}` : source;
  const prepared = await nyteAttach.prepareImage(uri, LONGEST_EDGE_PX, COMPRESS);
  if (prepared !== null) return { uri: prepared };

  const size = await Image.getSize(uri);
  const context = ImageManipulator.manipulate(uri);

  try {
    if (Math.max(size.width, size.height) > LONGEST_EDGE_PX) {
      context.resize(
        size.width >= size.height ? { width: LONGEST_EDGE_PX } : { height: LONGEST_EDGE_PX },
      );
    }

    const rendered = await context.renderAsync();

    try {
      const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: COMPRESS });

      return { uri: nyteAttach.keepFile(saved.uri, "Photo.jpg").uri };
    } finally {
      rendered.release();
    }
  } finally {
    context.release();
  }
}
