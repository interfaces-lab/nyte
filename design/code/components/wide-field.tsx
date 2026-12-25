// The NDS text field, as wide as its layer. Its own width is the browser's 20 characters.
import * as built from "../../nds/kit/out/primitives.js";
import type { TextFieldProps } from "../../nds/kit/primitives.tsx";

export function WideField({ value = "", placeholder = "A file in this folder, or a new path", ...rest }: TextFieldProps) {
  return (
    <div style={{ display: "grid", width: "100%" }}>
      <built.TextField value={value} placeholder={placeholder} {...rest} />
    </div>
  );
}
