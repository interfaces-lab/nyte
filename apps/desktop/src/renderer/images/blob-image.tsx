import { attachmentUrl } from "@nyte-ai/sdk/connect";
import type { IdChat, StoreFile } from "@nyte-ai/sdk/server";
import { createContext, use, useState } from "react";
import type { ReactElement } from "react";
import { ImagePlaceholder, ImagePreview } from "./image-preview.tsx";
import type { ImageMissing } from "./image-preview.tsx";

export const AttachmentChatContext = createContext<IdChat | undefined>(undefined);

export async function missingImage(src: string, ask: typeof fetch = fetch): Promise<ImageMissing> {
  try {
    const response = await ask(src, { method: "HEAD" });

    return response.status === 404 ? "removed" : "failed";
  } catch {
    return "failed";
  }
}

export function BlobImage({
  file,
  compact,
}: {
  readonly file: StoreFile;
  readonly compact?: boolean;
}): ReactElement {
  const chat = use(AttachmentChatContext);
  const [missing, setMissing] = useState<ImageMissing | undefined>(undefined);

  if (chat === undefined || missing !== undefined) {
    return <ImagePlaceholder name={file.name} missing={missing ?? "loading"} compact={compact} />;
  }

  const src = attachmentUrl(chat, file.path);

  return (
    <ImagePreview
      src={src}
      name={file.name}
      compact={compact}
      onError={() => {
        setMissing("loading");
        void missingImage(src).then(setMissing);
      }}
    />
  );
}
