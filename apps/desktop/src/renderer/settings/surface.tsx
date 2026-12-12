import { props } from "@stylexjs/stylex";
import type { Connection } from "@nyte-ai/sdk/connect";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffectEvent } from "react";
import type { ReactElement, ReactNode } from "react";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";
import type { DesktopCatalog } from "../models/catalog.ts";
import type { PlacedSettings } from "./placement.ts";
import { ProvidersSettings } from "./providers.tsx";
import { PluginGroups } from "./server-settings.tsx";
import { SETTINGS_SECTIONS, namesCustomSection, readCustomSection } from "./sections.ts";
import type { OpenSection } from "./sections.ts";
import { settingsStyles as styles } from "./settings.stylex.ts";

export function SettingsSurface({
  connection,
  section,
  placed,
  catalog,
  catalogError,
  onClose,
}: {
  readonly connection: Connection;
  readonly section: OpenSection;
  readonly placed: PlacedSettings;
  readonly catalog: DesktopCatalog | undefined;
  readonly catalogError: string | undefined;
  readonly onClose: () => void;
}): ReactElement {
  const close = useEffectEvent(onClose);

  useMountEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      close();
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  });

  if (namesCustomSection(section)) {
    const title = readCustomSection(section);

    return (
      <Surface title={title}>
        <PluginGroups connection={connection} groups={placed.custom.get(title) ?? []} />
      </Surface>
    );
  }

  const { title } = SETTINGS_SECTIONS[section];

  return (
    <Surface title={title}>
      <ProvidersSettings connection={connection} catalog={catalog} error={catalogError} />
      <PluginGroups connection={connection} groups={placed.preset.get(section) ?? []} />
    </Surface>
  );
}

function Surface({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div data-nyte-settings-surface data-nyte-scrollport="balanced" {...props(styles.content)}>
      <div {...props(styles.contentInner)}>
        <div {...props(styles.panel)}>
          <div {...props(styles.titleRow)}>
            <h1 {...props(settingsPatterns.pageTitle)}>{title}</h1>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}
