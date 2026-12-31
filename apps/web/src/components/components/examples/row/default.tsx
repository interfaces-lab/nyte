import { Icon } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";

const sessions = [
  { id: "onboarding", title: "Onboarding flow", updatedAt: "2m" },
  { id: "migration", title: "Schema migration", updatedAt: "1h" },
  { id: "release", title: "Release notes", updatedAt: "Yesterday" },
];

export function Component() {
  const [currentId, setCurrentId] = useState("migration");

  return (
    <div {...props(text.base, styles.list)}>
      {sessions.map((session) => (
        <Row key={session.id} interactive selected={session.id === currentId}>
          <Row.Primary
            aria-current={session.id === currentId ? "page" : undefined}
            onClick={() => setCurrentId(session.id)}
          >
            <Row.Leading>
              <Icon name="new-chat" size="sm" />
            </Row.Leading>
            <Row.Label>{session.title}</Row.Label>
            <Row.Meta>{session.updatedAt}</Row.Meta>
          </Row.Primary>
        </Row>
      ))}
    </div>
  );
}

const styles = create({
  list: {
    display: "flex",
    flexDirection: "column",
    gap: space.px,
    width: 300,
    padding: space.s1,
    borderRadius: radius.control,
    backgroundColor: role.sidebarMaterial,
    boxShadow: `inset 0 0 0 1px ${role.strokeQuaternary}`,
    color: role.contentSecondary,
    fontFamily: type.fontSans,
  },
});
