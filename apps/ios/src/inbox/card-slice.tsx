import type { ReactNode } from "react";
import { css, html } from "react-strict-dom";
import { Inset } from "../ui/layout.tsx";
import { radii, tokens } from "../ui/theme.ts";

export function CardSlice({
  first,
  last,
  children,
}: {
  first: boolean;
  last: boolean;
  children: ReactNode;
}) {
  return (
    <Inset>
      <html.div style={[styles.slice, first && styles.first, last && styles.last]}>
        {children}
      </html.div>
    </Inset>
  );
}

const styles = css.create({
  slice: {
    backgroundColor: tokens.groupedCard,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  first: {
    borderStartStartRadius: radii.groupedCard,
    borderStartEndRadius: radii.groupedCard,
  },
  last: {
    borderEndStartRadius: radii.groupedCard,
    borderEndEndRadius: radii.groupedCard,
  },
});
