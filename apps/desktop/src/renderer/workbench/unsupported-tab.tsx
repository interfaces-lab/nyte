import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { defineTabView } from "./tab-views.ts";

const styles = create({
  panel: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: space.s1,
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    padding: space.s6,
    textAlign: "center",
    textWrap: "balance",
  },
  hidden: { display: "none" },
  title: { margin: 0, color: role.contentPrimary },
  detail: { margin: 0, color: role.contentSecondary },
});

defineTabView({
  kind: "unsupported",
  Panel: ({ visible }) => (
    <div {...props(styles.panel, !visible && styles.hidden)}>
      <p {...props(text.base, styles.title)}>Nyte can’t show this tab</p>
      <p {...props(text.sm, styles.detail)}>Update Nyte to open it. The tab is kept.</p>
    </div>
  ),
});
