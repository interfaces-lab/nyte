import { create, props } from "@stylexjs/stylex";
import { useLayoutEffect, useRef } from "react";
import type { ReactElement, RefObject } from "react";
import { classic, TextMorph } from "torph";
import type { TorphPlugin } from "torph";

const styles = create({
  text: { display: "inline-block", verticalAlign: "top", whiteSpace: "nowrap" },
});

export function MorphText({ text }: { readonly text: string }): ReactElement {
  const element = useMorphedText(text);

  return <span ref={element} {...props(styles.text)} />;
}

export function useMorphedText(text: string): RefObject<HTMLSpanElement | null> {
  const element = useRef<HTMLSpanElement>(null);
  const morph = useRef<TextMorph | null>(null);
  const shown = useRef<string | null>(null);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- releases the torph morph the text effect may have created
  useLayoutEffect(() => {
    const node = element.current;

    return () => {
      const instance = morph.current;

      if (node === null || instance === null) return;
      if (typeof node.getAnimations === "function") {
        node.getAnimations({ subtree: true }).forEach((animation) => animation.cancel());
      }
      instance.destroy();
      node.replaceChildren();
      morph.current = null;
    };
  }, []);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- morphs to the new text before paint
  useLayoutEffect(() => {
    const node = element.current;

    if (node === null) return;
    const previous = shown.current;
    shown.current = text;

    if (morph.current !== null) {
      morph.current.update(text);

      return;
    }

    if (previous === null || previous === text || typeof node.animate !== "function") {
      node.textContent = text;

      return;
    }

    morph.current = createMorph(node, previous);
    morph.current.update(text);
  }, [text]);

  return element;
}

const CLASSIC = classic();
const LEAVE_FADE = 1 / 4;
const ARRIVE_DELAY = 1 / 8;
const ARRIVE_FADE = 1 / 2;

const PLUGINS: readonly TorphPlugin[] = [
  {
    ...CLASSIC,
    name: "nyte",
    kinds: {
      ...CLASSIC.kinds,
      text: {
        enter: (box, { delta, from, duration, ease }) => {
          for (const running of box.getAnimations()) running.cancel();
          const x = delta.x + (from?.tx ?? 0);
          const y = delta.y + (from?.ty ?? 0);
          const opacity = from === undefined || from.opacity >= 1 ? 0 : from.opacity;

          return [
            box.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], {
              duration,
              easing: ease,
              fill: "backwards",
            }),
            box.animate([{ opacity }, { opacity: 1 }], {
              duration: duration * ARRIVE_FADE,
              delay: duration * ARRIVE_DELAY,
              easing: ease,
              fill: "backwards",
            }),
          ];
        },
        exit: (box, { delta, duration, ease }) => [
          box.animate(
            { transform: `translate(${delta.x}px, ${delta.y}px)`, offset: 1 },
            { duration, easing: ease, fill: "both" },
          ),
          box.animate(
            { opacity: 0, offset: 1 },
            { duration: duration * LEAVE_FADE, easing: ease, fill: "both" },
          ),
        ],
      },
    },
  },
];

function createMorph(node: HTMLSpanElement, previous: string): TextMorph {
  const style = getComputedStyle(node);
  const durationToken = style.getPropertyValue("--nyte-duration-slow").trim();
  const parsed = Number.parseFloat(durationToken);
  const duration = Number.isFinite(parsed)
    ? parsed * (durationToken.endsWith("ms") ? 1 : 1000)
    : 220;
  const ease = style.getPropertyValue("--nyte-easing-out-quint").trim() || "ease-out";
  node.replaceChildren();
  const instance = new TextMorph({ element: node, duration, ease, plugins: PLUGINS });
  instance.update(previous);

  return instance;
}
