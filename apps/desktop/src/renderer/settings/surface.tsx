import { props } from "@stylexjs/stylex";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsView, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffectEvent } from "react";
import type { ReactElement, ReactNode } from "react";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";
import type { ModelCatalog } from "@nyte-ai/sdk/view";
import { AgentSettings } from "./agent.tsx";
import { AppearanceSettings } from "./appearance.tsx";
import type { PlacedSettings } from "./placement.ts";
import { ProvidersSettings } from "./providers.tsx";
import { RemoteAccess } from "./remote-access.tsx";
import { SavedSecretsSection } from "./secrets.tsx";
import { PluginGroups } from "./server-settings.tsx";
import { SETTINGS_SECTIONS, namesCustomSection, readCustomSection } from "./sections.ts";
import type { OpenSection, SettingsSection } from "./sections.ts";
import { settingsStyles as styles } from "./settings.stylex.ts";
import { ThemesSettings } from "./themes.tsx";
import { UsageRangePicker, UsageSettings } from "./usage-settings.tsx";

export function SettingsSurface({
  connection,
  section,
  placed,
  catalog,
  catalogError,
  modelsView,
  workspaces,
  onClose,
}: {
  readonly connection: Connection;
  readonly section: OpenSection;
  readonly placed: PlacedSettings;
  readonly catalog: ModelCatalog | undefined;
  readonly catalogError: string | undefined;
  readonly modelsView: ModelsView | undefined;
  readonly workspaces: readonly WorkspacesWorkspace[];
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
  const pages: Record<SettingsSection, ReactNode> = {
    "remote-access": <RemoteAccess connection={connection} />,
    appearance: <AppearanceSettings />,
    themes: <ThemesSettings />,
    usage: (
      <UsageSettings connection={connection} modelsView={modelsView} workspaces={workspaces} />
    ),
    agents: (
      <AgentSettings connection={connection} modelsView={modelsView} catalogError={catalogError} />
    ),
    secrets: <SavedSecretsSection connection={connection} />,
    providers: <ProvidersSettings connection={connection} catalog={catalog} error={catalogError} />,
  };

  return (
    <Surface
      key={section}
      title={title}
      actions={section === "usage" ? <UsageRangePicker /> : undefined}
    >
      {pages[section]}
      <PluginGroups connection={connection} groups={placed.preset.get(section) ?? []} />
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
    <div
      data-nyte-settings-surface
      data-nyte-scrollport="balanced"
      {...props(styles.content, styles.unselectable)}
    >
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
