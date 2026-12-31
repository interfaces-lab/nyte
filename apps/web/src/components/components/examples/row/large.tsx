import { Button } from "@nyte-ai/ui/button";
import { Row } from "@nyte-ai/ui/row";
import { radius } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <div {...props(text.base, styles.settings)}>
      <Row size="lg">
        <Row.Body>
          <Row.Label>Claude Sonnet</Row.Label>
          <Row.Description>200K context · $3 / $15</Row.Description>
        </Row.Body>
        <Row.Actions>
          <Button variant="outline">Hide</Button>
        </Row.Actions>
      </Row>
    </div>
  );
}

const styles = create({
  settings: {
    width: 360,
    borderRadius: radius.card,
    backgroundColor: role.bgElevated,
    boxShadow: `inset 0 0 0 1px ${role.strokeQuaternary}`,
    fontFamily: type.fontSans,
  },
});
