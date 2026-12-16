import { props } from "@stylexjs/stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { Fragment, useRef } from "react";
import type { ReactElement, RefObject } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { Button } from "@nyte-ai/ui/button";
import { loadDeferred, useDeferred } from "./lazy-modules.tsx";
import type { DeferredRuntimes } from "./lazy-modules.tsx";
import type { CodeStream } from "./highlight-code.ts";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useCopyConfirmation } from "../lib/use-copy-confirmation.ts";
import { codeBlockStyles } from "../shared/prose.stylex.ts";

function codeLanguage(lang: string): string {
  return lang.trim().toLowerCase().split(/\s+/u)[0] ?? "";
}

function highlightLines(
  runtime: DeferredRuntimes["highlight"],
  stream: RefObject<CodeStream | undefined>,
  code: string,
  language: string,
  streaming: boolean,
): readonly string[] | undefined {
  const open = stream.current;

  if (streaming) {
    const lines = open === undefined ? undefined : runtime.streamCode(open, code);

    if (lines !== undefined) return lines;
    open?.tokenizer.dispose();
    stream.current = runtime.openCodeStream(language);

    return stream.current === undefined ? undefined : runtime.streamCode(stream.current, code);
  }

  stream.current = undefined;

  return (
    (open === undefined ? undefined : runtime.finishCode(open, code)) ??
    runtime.highlightCode(code, language)
  );
}

function HighlightedCode({
  code,
  language,
  streaming,
}: {
  code: string;
  language: string;
  streaming: boolean;
}): ReactElement {
  const highlight = useDeferred("highlight");
  const runtime = highlight === "failed" ? undefined : highlight;
  const stream = useRef<CodeStream | undefined>(undefined);

  useMountEffect(() => () => {
    stream.current?.tokenizer.dispose();
    stream.current = undefined;
  });

  const lines =
    runtime === undefined
      ? undefined
      : // oxlint-disable-next-line react/refs -- feeding the same code twice adds nothing, so a repeated or discarded render stays correct
        highlightLines(runtime, stream, code, language, streaming);

  if (lines === undefined) return <code>{code}</code>;

  return (
    <code>
      {lines.map((html, index) => (
        <Fragment key={index}>
          {index > 0 && "\n"}
          <span dangerouslySetInnerHTML={{ __html: html }} />
        </Fragment>
      ))}
    </code>
  );
}

/** Highlighted code with no frame, for a signature inside a popup. */
export function CodeText({ code, lang }: { code: string; lang: string }): ReactElement {
  const language = codeLanguage(lang);

  useMountEffect(() => {
    if (language !== "") void loadDeferred("highlight").catch(() => undefined);
  });

  return <HighlightedCode code={code} language={language} streaming={false} />;
}

export function CodeBlock({
  code,
  lang,
  streaming = false,
}: {
  code: string;
  lang: string;
  streaming?: boolean;
}): ReactElement {
  const language = codeLanguage(lang);
  const confirmation = useCopyConfirmation();
  const copied = confirmation.copied;

  useMountEffect(() => {
    if (language !== "") void loadDeferred("highlight").catch(() => undefined);
  });

  return (
    <figure {...props(codeBlockStyles.figure)}>
      <span {...props(codeBlockStyles.copy)}>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="sm"
                variant="outline"
                iconOnly
                icon={copied ? "checkmark" : "copy"}
                data-copied={copied || undefined}
                aria-label={language === "" ? "Copy code block" : `Copy ${language} code block`}
                onClick={() => confirmation.copy(code)}
              />
            }
          />
          <TooltipContent>{copied ? "Copied" : "Copy code"}</TooltipContent>
        </Tooltip>
      </span>
      <div data-nyte-scrollport {...props(codeBlockStyles.scroll)}>
        <pre data-nyte-code {...props(text.code, codeBlockStyles.pre)}>
          <HighlightedCode code={code} language={language} streaming={streaming} />
        </pre>
      </div>
    </figure>
  );
}
