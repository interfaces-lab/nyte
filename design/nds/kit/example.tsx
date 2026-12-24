import type { ComponentType, ReactElement } from "react";

/** Lays an example out as the docs site does: small pieces in a row that wraps, the rest in a column. */
export const example = (Example: ComponentType, layout: "row" | "column"): (() => ReactElement) =>
  function Placed() {
    return (
      <div data-kit-example={layout}>
        <Example />
      </div>
    );
  };
