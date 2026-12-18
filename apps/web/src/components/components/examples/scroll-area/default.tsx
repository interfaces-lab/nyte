import { Row } from "@nyte-ai/ui/row";
import { ScrollArea } from "@nyte-ai/ui/scroll-area";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

const CHATS = [
  "Fix the flaky upload test",
  "Rename the session store",
  "Draft the release notes",
  "Port the diff view to StyleX",
  "Profile the chat switch",
  "Add a dark mode screenshot",
  "Trim the bundle",
  "Review the API changes",
  "Write the migration guide",
  "Check the forced colours mode",
];

export function Component() {
  return (
    <div {...props(hairline.ring, styles.frame)}>
      <ScrollArea xstyle={styles.list}>
        {CHATS.map((chat) => (
          <Row key={chat} interactive>
            <Row.Primary>
              <Row.Label>{chat}</Row.Label>
            </Row.Primary>
          </Row>
        ))}
      </ScrollArea>
    </div>
  );
}

const styles = create({
  frame: { display: "flex", width: 280, height: 180, borderRadius: radius.card },
  list: { flex: 1, padding: space.s1 },
});
