import { props } from "@stylexjs/stylex";
import type { ComponentProps, ElementType, ReactElement } from "react";

import { mergeStyleProps } from "./style.ts";
import type { StyledProps, XStyle } from "./style.ts";
import type { Restyle, restyleContracts } from "./styles/contracts.ts";

export function styled<Name extends keyof typeof restyleContracts, Part extends ElementType>(
  contract: Name,
  Part: Part,
  base?: XStyle,
  slot?: string,
): (props: StyledProps<ComponentProps<Part>, Restyle<Name>>) => ReactElement {
  const Element: ElementType = Part;

  function Styled({
    xstyle,
    className,
    style,
    ...rest
  }: StyledProps<ComponentProps<Part>, Restyle<Name>>): ReactElement {
    return (
      <Element
        data-slot={slot}
        {...rest}
        {...mergeStyleProps(props(base, xstyle), className, style)}
      />
    );
  }

  Styled.displayName = contract;

  return Styled;
}
