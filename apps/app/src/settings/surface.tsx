import { props } from "@stylexjs/stylex";
import { useParams } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";
import { SETTINGS_PAGES } from "./pages.ts";
import type { PageInfo } from "./pages.ts";
import { PluginGroups, usePlacedSettings } from "./plugin-settings.tsx";
import { namesCustomSection, readCustomSection } from "../settings-sections/sections.ts";
import type { OpenSection } from "../settings-sections/sections.ts";
import { settingsStyles as styles } from "../settings-rows/settings.stylex.ts";

export function SettingsSurface(): ReactElement {
  const section: OpenSection = useParams({ from: "/settings/$section" }).section;
  const placed = usePlacedSettings();

  if (namesCustomSection(section)) {
    const title = readCustomSection(section);

    return (
      <Surface title={title}>
        <PluginGroups groups={placed.custom.get(title) ?? []} />
      </Surface>
    );
  }

  const { title, Page, Actions }: PageInfo = SETTINGS_PAGES[section];

  return (
    <Surface title={title} actions={Actions === undefined ? undefined : <Actions />}>
      <Page />
      <PluginGroups groups={placed.preset.get(section) ?? []} />
    </Surface>
  );
}

function Surface({
  title,
  actions,
  children,
}: {
  readonly title: string;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div data-nyte-settings-surface data-nyte-scrollport="balanced" {...props(styles.content)}>
      <div {...props(styles.contentInner)}>
        <div {...props(styles.panel)}>
          <div {...props(styles.titleRow)}>
            <h1 {...props(settingsPatterns.pageTitle)}>{title}</h1>
            {actions}
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}
