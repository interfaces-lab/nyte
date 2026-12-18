import { create, props } from "@stylexjs/stylex";
import { Fragment, useRef } from "react";
import type { ReactElement, RefObject } from "react";

import { Button } from "../button.tsx";
import type { CodeStream } from "../highlights.ts";
import { radius, space, media } from "../styles/schema.stylex.ts";
import { text } from "../styles/text.stylex.ts";
import { motion, role, type } from "../styles/vars.stylex.ts";
import { Tooltip, TooltipContent, TooltipTrigger } from "../tooltip.tsx";
import { useCopyConfirmation } from "../use-copy-confirmation.ts";
import { useMountEffect } from "../use-mount-effect.ts";
import { loadDeferred, useDeferred } from "./deferred.ts";
import type { Runtimes } from "./deferred.ts";

/**
 * The styles of {@linkcode CodeBlock}'s frame, its scrolling box and its `pre`, for an editor that
 * draws its own editable code block to match.
 */
export const codeBlockStyles = create({
  figure: {
    position: "relative",
    marginBlockStart: { default: space.s2, ":first-child": 0 },
    marginBlockEnd: { default: space.s2, ":last-child": 0 },
    marginInline: 0,
    overflow: "clip",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: role.strokeQuaternary,
    borderRadius: radius.card,
    backgroundColor: role.bgBase,
    "--_code-copy-opacity": {
      default: 0,
      ":hover": { [media.hover]: 1 },
      ":focus-within": 1,
      ":has([data-copied])": 1,
    },
  },
  scroll: { maxWidth: "100%", overflowX: "auto", overflowY: "hidden" },
  pre: {
    margin: 0,
    paddingBlock: space.s1_5,
    paddingInline: space.s2_5,
    color: role.contentPrimary,
    fontWeight: type.weightRegular,
    whiteSpace: "pre",
    userSelect: "text",
  },
});

const styles = create({
  copy: {
    position: "absolute",
    insetBlockStart: space.s1,
    insetInlineEnd: space.s1,
    zIndex: 1,
    display: "flex",
    opacity: "var(--_code-copy-opacity)",
    transitionProperty: "opacity",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
});

function codeLanguage(language: string): string {
  return language.trim().toLowerCase().split(/\s+/u)[0] ?? "";
}

function highlightLines(
  runtime: Runtimes["highlight"],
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
  readonly code: string;
  readonly language: string;
  readonly streaming: boolean;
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
        // oxlint-disable-next-line react/no-array-index-key -- a line's number is its identity; a block that streams only grows at its end
        <Fragment key={index}>
          {index > 0 && "\n"}
          <span dangerouslySetInnerHTML={{ __html: html }} />
        </Fragment>
      ))}
    </code>
  );
}

function useHighlighter(language: string): void {
  useMountEffect(() => {
    if (language !== "") void loadDeferred("highlight").catch(() => undefined);
  });
}

/** Highlighted code with no frame, such as a signature inside a popup. */
export function CodeText({
  code,
  language: asked,
}: {
  readonly code: string;
  readonly language: string;
}): ReactElement {
  const language = codeLanguage(asked);

  useHighlighter(language);

  return <HighlightedCode code={code} language={language} streaming={false} />;
}

/** A framed block of highlighted code with a button that copies it. */
export function CodeBlock({
  code,
  language: asked,
  streaming = false,
}: {
  readonly code: string;
  readonly language: string;
  readonly streaming?: boolean;
}): ReactElement {
  const language = codeLanguage(asked);
  const confirmation = useCopyConfirmation();
  const copied = confirmation.status === "copied";

  useHighlighter(language);

  return (
    <figure {...props(codeBlockStyles.figure)}>
      <span {...props(styles.copy)}>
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
