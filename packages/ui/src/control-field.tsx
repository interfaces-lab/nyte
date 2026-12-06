import { Field } from "@base-ui/react/field";
import { create, props } from "@stylexjs/stylex";
import { useId } from "react";
import type { ReactElement, ReactNode } from "react";

import { row, space } from "./styles/schema.stylex.ts";
import { selectionWithin } from "./selection.ts";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps, XStyle } from "./style.ts";
import { text } from "./styles/text.stylex.ts";
import { appearance, role } from "./styles/vars.stylex.ts";

const styles = create({
  field: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    width: "100%",
    minHeight: row.heightMd,
    color: role.contentPrimary,
    cursor: appearance.cursorInteractive,
  },
  controlEnd: { justifyContent: "space-between" },
  copy: { display: "flex", flexDirection: "column", gap: space.s0_5, minWidth: 0 },
  description: { color: role.contentSecondary },
});

export type ControlFieldProps<Style extends XStyle> = Pick<
  StyledProps<Field.Root.Props, Style>,
  "className" | "style" | "xstyle"
> & {
  readonly label: string;
  readonly description?: string;
  readonly id?: string;
};

export function ControlField({
  kind,
  field: { label, description, id, xstyle, className, style },
  children,
}: {
  readonly kind: "checkbox" | "switch";
  readonly field: ControlFieldProps<XStyle>;
  readonly children: (control: { id: string; "aria-labelledby": string }) => ReactNode;
}): ReactElement {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const labelId = `${controlId}-label`;
  const control = children({ id: controlId, "aria-labelledby": labelId });
  const copy = (
    <span {...props(styles.copy)}>
      <span id={labelId}>{label}</span>
      {description !== undefined && (
        <Field.Description render={<span />} {...props(text.sm, styles.description)}>
          {description}
        </Field.Description>
      )}
    </span>
  );

  return (
    <Field.Root
      {...mergeStyleProps(
        props(text.base, styles.field, kind === "switch" && styles.controlEnd, xstyle),
        className,
        style,
      )}
      render={
        <label
          htmlFor={controlId}
          onClickCapture={(event) => {
            const { target, currentTarget } = event;

            if (
              target instanceof Element &&
              (target === currentTarget.control || target.closest(`[role="${kind}"]`))
            ) {
              return;
            }

            if (event.shiftKey || selectionWithin(currentTarget)) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
        />
      }
    >
      {kind === "switch" ? copy : control}
      {kind === "switch" ? control : copy}
    </Field.Root>
  );
}
