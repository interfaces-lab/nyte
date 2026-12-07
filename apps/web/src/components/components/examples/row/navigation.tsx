import { Icon } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import { radius } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";

const sections = [
  { id: "general", icon: "settings", title: "General" },
  { id: "appearance", icon: "canvas-grid", title: "Appearance" },
  { id: "models", icon: "box-3d", title: "Models" },
] as const;

export function Component() {
  const [current, setCurrent] = useState<string>("general");

  return (
    <div {...props(styles.list)}>
      {sections.map((section) => (
        <Row
          key={section.id}
          variant="nav"
          selected={section.id === current}
          aria-current={section.id === current ? "page" : undefined}
          onClick={() => setCurrent(section.id)}
        >
          <Row.Leading>
            <Icon name={section.icon} size="sm" />
          </Row.Leading>
          <Row.Label>{section.title}</Row.Label>
        </Row>
      ))}
    </div>
  );
}

const styles = create({
  list: {
    display: "flex",
    flexDirection: "column",
    gap: 1,
    width: 300,
    padding: 4,
    borderRadius: radius.control,
    backgroundColor: role.sidebarMaterial,
    boxShadow: `inset 0 0 0 1px ${role.strokeQuaternary}`,
    color: role.contentSecondary,
    fontFamily: type.fontSans,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
  },
});
