import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { PreviewCard, PreviewCardContent, PreviewCardTrigger } from "@nyte-ai/ui/preview-card";
import { glyph, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <PreviewCard>
      <PreviewCardTrigger render={<Button variant="outline">Fix Flaky Tests</Button>} />
      <PreviewCardContent side="right" align="start" aria-label="Details for Fix Flaky Tests">
        <span {...props(styles.title)}>Fix Flaky Tests</span>
        <span {...props(text.sm, styles.detail)}>
          <span {...props(styles.detailIcon)}>
            <Icon name="git-branch" size="sm" />
          </span>
          <span>nyte-ai/nyte</span>
        </span>
        <span {...props(text.sm, styles.detail)}>
          <span {...props(styles.detailIcon)}>
            <Icon name="folder" size="sm" />
          </span>
          <span>~/Developer/nyte</span>
        </span>
      </PreviewCardContent>
    </PreviewCard>
  );
}

const styles = create({
  title: { fontWeight: type.weightMedium },
  detail: {
    display: "grid",
    gridTemplateColumns: `${glyph.sm} minmax(0, 1fr)`,
    alignItems: "center",
    gap: space.s1_5,
    marginBlockStart: space.s1_5,
    color: role.contentSecondary,
  },
  detailIcon: { display: "grid", placeItems: "center", color: role.contentTertiary },
});
