import { css, html } from "react-strict-dom";
import { textStyles, textTones } from "../ui/theme.ts";

const MINUS = "\u2212";

/** Lines added and removed, as `+18 −3` in the diff colours. */
export function DiffStat({ added, removed }: { added: number; removed: number }) {
  return (
    <html.span style={[textStyles.code, styles.tabular]}>
      {added > 0 ? <html.span style={textTones.successInk}>{`+${String(added)}`}</html.span> : null}
      {added > 0 && removed > 0 ? " " : null}
      {removed > 0 ? (
        <html.span style={textTones.errorInk}>{`${MINUS}${String(removed)}`}</html.span>
      ) : null}
    </html.span>
  );
}

const styles = css.create({
  tabular: { fontVariant: "tabular-nums" },
});
