import { create, props } from "@stylexjs/stylex";
import { useMorphedText } from "../markdown/morph-text.tsx";

const styles = create({
  number: {
    display: "inline-block",
    position: "relative",
    clipPath: "inset(0)",
    fontVariantNumeric: "tabular-nums",
  },
  value: { opacity: 0, userSelect: "none" },
  morph: { position: "absolute", top: 0, insetInlineStart: 0 },
});

export function AnimatedNumber({ value }: { readonly value: number }) {
  const element = useMorphedText(String(value));

  return (
    <span {...props(styles.number)}>
      <span {...props(styles.value)}>{String(value)}</span>
      <span aria-hidden="true" {...props(styles.morph)}>
        <span ref={element} />
      </span>
    </span>
  );
}
