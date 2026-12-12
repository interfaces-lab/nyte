import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Image } from "react-native";
import { nyteAttach } from "../../modules/nyte-attach/src/nyte-attach.ts";

const LONGEST_EDGE_PX = 1568;

const COMPRESS = 0.8;

/**
 * A photo ready to send: a JPEG this app keeps in an attachment folder of its own, so a draft or a
 * queued message that holds it outlives a relaunch. `discardAttachment` deletes it.
 */
export interface PreparedImage {
  readonly uri: string;
}

/**
 * Re-encodes a photo as a JPEG of at most 1568 pixels on its long side and keeps it. 1568 is the
 * most Anthropic's models look at before they scale an image down themselves, so a larger photo
 * would only take longer to upload.
 */
export async function prepareImage(source: string): Promise<PreparedImage> {
  const uri = source.startsWith("/") ? `file://${source}` : source;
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
