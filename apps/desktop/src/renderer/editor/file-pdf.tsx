import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useDeferred } from "../lib/deferred.ts";
import { pdfRuntime } from "./pdf-runtime.ts";
import type { PdfRuntime } from "./pdf-runtime.ts";
import { FileMessage, RevealButton, viewerRoot, viewerStyles } from "./file-viewers.tsx";
import type { MediaFile } from "./file-reads.ts";
import { readPdf } from "./pdf-query.ts";
import { formatBytes } from "../lib/format-bytes.ts";
import type { PdfFile } from "./pdf/pdfjs.ts";

type Opened =
  | { readonly version: string; readonly kind: "ready"; readonly file: PdfFile }
  | { readonly version: string; readonly kind: "failed"; readonly error: Error };

export function FilePdf(input: {
  readonly active: boolean;
  readonly document: MediaFile;
  readonly url: string;
}): ReactElement {
  const loaded = useDeferred(pdfRuntime);

  useMountEffect(() => {
    void pdfRuntime.load().catch(() => undefined);
  });

  if (loaded.kind === "failed") {
    return (
      <FileMessage active={input.active} title="PDFs can't be previewed here.">
        <span>PDF · {formatBytes(input.document.size)}</span>
        <RevealButton path={input.document.path} />
      </FileMessage>
    );
  }

  if (loaded.kind === "loading") return <FileMessage active={input.active} title="Opening file…" />;

  return <PdfDocument {...input} runtime={loaded.module} />;
}

export function PdfDocument(input: {
  readonly active: boolean;
  readonly document: MediaFile;
  readonly url: string;
  readonly runtime: PdfRuntime;
}): ReactElement {
  const path = input.document.path;
  const runtime = input.runtime;
  const version = input.document.version;
  const [opened, setOpened] = useState<Opened>();

  const open = (
    <OpenPdf
      key={version}
      url={input.url}
      version={version}
      runtime={runtime}
      onOpened={setOpened}
    />
  );

  if (opened === undefined) {
    return (
      <>
        {open}
        <FileMessage active={input.active} title="Opening file…" />
      </>
    );
  }

  if (opened.kind === "failed") {
    return (
      <>
        {open}
        <FileMessage
          active={input.active}
          alert
          title={
            opened.error.name === "PasswordException"
              ? "This PDF is password-protected."
              : "This PDF could not be opened."
          }
        >
          {opened.error.name !== "PasswordException" && (
            <span {...props(viewerStyles.messageDetail)}>{opened.error.message}</span>
          )}
          <RevealButton path={path} />
        </FileMessage>
      </>
    );
  }

  return (
    <>
      {open}
      <div {...viewerRoot(input.active)}>
        <runtime.PdfViewer
          file={opened.version === version ? opened.file : undefined}
          label={path.split("/").at(-1) ?? path}
        />
      </div>
    </>
  );
}

function OpenPdf(input: {
  readonly url: string;
  readonly version: string;
  readonly runtime: PdfRuntime;
  readonly onOpened: (opened: Opened) => void;
}): null {
  useMountEffect(() => {
    const stop = new AbortController();
    let close: (() => void) | undefined;

    readPdf(
      input.url,
      input.runtime.openPdf,
      (release) => {
        if (stop.signal.aborted) release();
        else close = release;
      },
      stop.signal,
    ).then(
      (file) => {
        if (!stop.signal.aborted) input.onOpened({ version: input.version, kind: "ready", file });
      },
      (cause: unknown) => {
        if (stop.signal.aborted) return;
        input.onOpened({
          version: input.version,
          kind: "failed",
          error: cause instanceof Error ? cause : new Error(String(cause)),
        });
      },
    );

    return () => {
      stop.abort();
      close?.();
    };
  });

  return null;
}
