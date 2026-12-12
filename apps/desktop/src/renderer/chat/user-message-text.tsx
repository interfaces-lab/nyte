import type { StoreFile as MessageFile } from "@nyte-ai/sdk/server";
import { useState } from "react";
import type { ReactElement } from "react";
import { attachmentUrl } from "../composer/composer-files.ts";
import { ComposerReadOnly } from "../composer/editor-surface.tsx";
import { ImagePlaceholder, ImagePreview } from "../shared/image-preview.tsx";
import type { ImageMissing } from "../shared/image-preview.tsx";
import { useTranscriptScope } from "./transcript-context.ts";

export function UserMessageText({ text }: { readonly text: string }): ReactElement {
  return text.length > 100_000 ? (
    <>Message is too long to display</>
  ) : (
    <ComposerReadOnly text={text} />
  );
}

export function messageImages(files: readonly MessageFile[]): readonly MessageFile[] {
  return files.filter((file) => file.mime.startsWith("image/"));
}

/**
 * Why an image didn't load: the server answers 404 once it no longer keeps the file, as after
 * storage maintenance removed an old chat's images; anything else is a failure.
 */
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
  readonly file: MessageFile;
  readonly compact?: boolean;
}): ReactElement {
  const chat = useTranscriptScope()?.chatId;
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
