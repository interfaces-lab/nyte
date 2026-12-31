import { Button } from "@nyte-ai/ui/button";
import { QuestionnaireTitle } from "@nyte-ai/ui/questionnaire";
import { props } from "@stylexjs/stylex";
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { flushSync } from "react-dom";
import { QUESTION_LINES, questionCardStyles as styles } from "./question-card.stylex.ts";

/** The question, clamped to four lines that fade out, with Show More over the faded end when it runs longer. */
export function QuestionText({
  id,
  text,
}: {
  readonly id: string;
  readonly text: string;
}): ReactElement {
  const clipId = useId();
  const contentRef = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const [expanded, setExpanded] = useState(false);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- measures the question before paint for the expand control; the observer's first report arrives after the frame's own layout, so the read forces none
  useLayoutEffect(() => {
    const content = contentRef.current;

    if (content === null) return undefined;

    const observer = new ResizeObserver(() => {
      const lineHeight = Number.parseFloat(getComputedStyle(content).lineHeight);
      flushSync(() => setOverflowing(content.scrollHeight > lineHeight * QUESTION_LINES));
    });

    observer.observe(content);

    return () => observer.disconnect();
  }, []);

  const clamped = overflowing && !expanded;

  return (
    <div data-slot="question-text" {...props(styles.question)}>
      <div
        id={clipId}
        {...props(
          styles.questionClip,
          !expanded && styles.questionClipped,
          clamped && styles.questionFade,
        )}
      >
        <div ref={contentRef}>
          <QuestionnaireTitle render={<h2 />} id={id} aria-live="polite" aria-atomic>
            {text}
          </QuestionnaireTitle>
        </div>
      </div>
      {clamped && <span aria-hidden="true" {...props(styles.questionBlur)} />}
      {overflowing && (
        <Button
          variant="ghost"
          tone="neutral"
          size="xs"
          aria-controls={clipId}
          aria-expanded={expanded}
          xstyle={expanded ? styles.less : styles.more}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show Less" : "Show More"}
        </Button>
      )}
    </div>
  );
}
