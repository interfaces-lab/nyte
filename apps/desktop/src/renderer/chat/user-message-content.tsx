import type { ReactElement } from "react";
import { ComposerReadOnly } from "../composer/composer-surface.tsx";

export function UserMessageText({ text }: { readonly text: string }): ReactElement {
  return text.length > 100_000 ? (
    <>Message is too long to display</>
  ) : (
    <ComposerReadOnly text={text} />
  );
}
