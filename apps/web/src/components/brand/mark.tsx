import type { ComponentProps } from "react";

interface WordmarkProps extends ComponentProps<"span"> {
  size?: number;
}

export function NyteWordmark({ size = 18, className, style, ...props }: WordmarkProps) {
  return (
    <span
      className={`inline-flex items-center text-current ${className ?? ""}`}
      style={style}
      {...props}
    >
      <span
        style={{ "--mark-size": `${size}px` }}
        className="text-(length:--mark-size) leading-none font-semibold tracking-mark"
      >
        Nyte
      </span>
    </span>
  );
}
