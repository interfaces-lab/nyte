import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Image } from "react-native";
import { nyteAttach } from "../../modules/nyte-attach/src/nyte-attach.ts";

const LONGEST_EDGE_PX = 1568;

const COMPRESS = 0.8;

export interface PreparedImage {
  readonly uri: string;
}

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
