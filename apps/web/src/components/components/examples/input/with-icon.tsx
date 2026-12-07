import { Icon } from "@nyte-ai/ui/icon";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { Kbd } from "@nyte-ai/ui/kbd";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <div {...props(styles.stack)}>
      <InputGroup>
        <Icon name="search" size="xs" />
        <Input placeholder="Search files..." aria-label="Search files" />
      </InputGroup>
      <InputGroup variant="quiet">
        <Icon name="search" size="xs" />
        <Input placeholder="Jump to session..." aria-label="Jump to session" />
        <Kbd keys={["⌘", "K"]} plain />
      </InputGroup>
    </div>
  );
}

const styles = create({
  stack: { display: "grid", gap: space.s3, width: 320, maxWidth: "100%" },
});
