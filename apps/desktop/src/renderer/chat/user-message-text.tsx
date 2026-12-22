import type { StoreFile as MessageFile } from "@nyte-ai/sdk/server";
import type { ReactElement } from "react";
import { ComposerReadOnly } from "../composer/editor-surface.tsx";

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
