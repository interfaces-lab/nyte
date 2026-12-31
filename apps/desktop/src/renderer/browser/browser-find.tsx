import { create, props } from "@stylexjs/stylex";
import { useImperativeHandle, useRef, useState } from "react";
import type { ReactElement, Ref } from "react";
import type { BrowserFindResult } from "../../shared/browser-contract.ts";
import { Button } from "@nyte-ai/ui/button";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { browserBridge } from "./browser-bridge.ts";
import { setBrowserFinding } from "./browser-surfaces.ts";

const styles = create({
  bar: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    flexShrink: 0,
    paddingBlock: space.s1,
    paddingInline: space.s2_5,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: role.strokeQuaternary,
  },
  field: { width: 260, maxWidth: "60%" },
  count: {
    minWidth: 64,
    color: role.contentSecondary,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
});

const NONE: BrowserFindResult = { active: 0, total: 0 };

export interface FindBarHandle {
  focus(): void;
  step(direction: "next" | "previous"): void;
}

export function FindBar({
  surface,
  ref,
  onClose,
}: {
  readonly surface: string;
  readonly ref: Ref<FindBarHandle>;
  readonly onClose: () => void;
}): ReactElement {
  const inputRef = useRef<HTMLInputElement>(null);
  const [findText, setFindText] = useState("");
  const [result, setResult] = useState<BrowserFindResult>(NONE);

  const find = (query: string, direction: "next" | "previous"): void => {
    const browser = browserBridge();

    if (browser === undefined) return;
    void browser
      .find({ surface, text: query, direction })
      .then(setResult)
      .catch(() => setResult(NONE));
  };

  const close = (): void => {
    find("", "next");
    setBrowserFinding(surface, false);
    onClose();
  };

  useImperativeHandle(ref, () => ({
    focus: () => {
      inputRef.current?.focus();
      inputRef.current?.select();
    },
    step: (direction) => {
      if (findText !== "") find(findText, direction);
    },
  }));

  return (
    <div role="search" aria-label="Find in page" {...props(styles.bar)}>
      <InputGroup xstyle={styles.field}>
        <Input
          ref={inputRef}
          autoFocus
          type="text"
          autoComplete="off"
          spellCheck={false}
          aria-label="Find in page"
          placeholder="Find in page"
          value={findText}
          onValueChange={(value, details) => {
            setFindText(value);

            if (!(details.event instanceof InputEvent && details.event.isComposing)) {
              find(value, "next");
            }
          }}
          onCompositionEnd={(event) => find(event.currentTarget.value, "next")}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;

            if (event.key === "Enter") {
              event.preventDefault();
              find(findText, event.shiftKey ? "previous" : "next");
            }

            if (event.key === "Escape") {
              event.preventDefault();
              close();
            }
          }}
        />
      </InputGroup>
      <span {...props(text.sm, styles.count)} aria-live="polite">
        {findText === ""
          ? ""
          : result.total === 0
            ? "No matches"
            : `${String(result.active)} of ${String(result.total)}`}
      </span>
      <Button
        iconOnly
        icon="arrow-up"
        size="sm"
        aria-label="Previous match"
        disabled={result.total === 0}
        onClick={() => find(findText, "previous")}
      />
      <Button
        iconOnly
        icon="arrow-down"
        size="sm"
        aria-label="Next match"
        disabled={result.total === 0}
        onClick={() => find(findText, "next")}
      />
      <Button iconOnly icon="x" size="sm" aria-label="Close find" onClick={close} />
    </div>
  );
}
