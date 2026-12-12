import type { StoreFile as MessageFile } from "@nyte-ai/sdk/server";
import { useState } from "react";
import type { ReactElement } from "react";
import { attachmentUrl } from "../composer/composer-files.ts";
import { ComposerReadOnly } from "../composer/editor-surface.tsx";
import { ImagePlaceholder, ImagePreview } from "../shared/image-preview.tsx";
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

export function BlobImage({
  file,
  compact,
}: {
  readonly file: MessageFile;
  readonly compact?: boolean;
}): ReactElement {
  const chat = useTranscriptScope()?.chatId;
  const [failed, setFailed] = useState(false);

  if (chat === undefined || failed) {
    return <ImagePlaceholder name={file.name} failed={failed} compact={compact} />;
  }

  return (
    <ImagePreview
      src={attachmentUrl(chat, file.path)}
      name={file.name}
      compact={compact}
      onError={() => setFailed(true)}
    />
  );
}
