import { Icon } from "@nyte-ai/ui/icon";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { Row } from "@nyte-ai/ui/row";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { chatListStyles as rail } from "../../chat-list/chat-list.stylex.ts";
import { FontFamilySelect, fontSelectGroups } from "../../settings/font-family-select.tsx";
import type { FontOption } from "../../settings/font-family-select.tsx";
import {
  NumberRow,
  SelectRow,
  SettingsRow,
  SettingsSection,
  SwitchRow,
} from "../../settings-rows/rows.tsx";
import { settingsStyles as styles } from "../../settings-rows/settings.stylex.ts";
import { settingsPatterns } from "../../theme/settings-patterns.stylex.ts";
import { codeFontFamily, localFontFamily, localFontSelection } from "../../theme/fonts.ts";
import type { CodeFont } from "../../theme/fonts.ts";
import { useDeviceSetting } from "./device.ts";
import type { CodeSettings, DeviceSetting, LocalFonts } from "./device.ts";
import { search, shows, where } from "./model.ts";
import type { Found, SettingsCatalog, SettingsEntry, Unlocked } from "./model.ts";

/** Which page the settings show, or what they were searched for. */
export interface SettingsPlace {
  readonly category: string;
  readonly query: string;
}

const CODE_FONT_OPTIONS = [
  { value: "system", label: "System Mono", fontFamily: codeFontFamily("system") },
  {
    value: "jetbrains-mono",
    label: "JetBrains Mono",
    fontFamily: codeFontFamily("jetbrains-mono"),
  },
] as const satisfies readonly FontOption<CodeFont>[];

function useUnlocked(settings: CodeSettings): Unlocked {
  return { developer: useDeviceSetting(settings.developerMode) };
}

/** The settings' half of the sidebar: back to the files, search, and the categories. */
export function SettingsNavigation({
  catalog,
  settings,
  place,
  onPlace,
  onClose,
}: {
  readonly catalog: SettingsCatalog;
  readonly settings: CodeSettings;
  readonly place: SettingsPlace;
  readonly onPlace: (place: SettingsPlace) => void;
  readonly onClose: () => void;
}): ReactElement {
  const unlocked = useUnlocked(settings);
  const found = search(catalog, place.query, unlocked);
  const categories =
    place.query.trim() === ""
      ? catalog.filter((category) => category.sections.some((section) => shows(section, unlocked)))
      : catalog.filter((category) => found.some((hit) => hit.category === category));

  return (
    <nav aria-label="Settings" {...props(styles.navigation)}>
      <Row interactive xstyle={[rail.navRow, styles.back]}>
        <Row.Primary onClick={onClose}>
          <Row.Leading xstyle={rail.navLeading}>
            <Icon name="arrow-left" size="sm" />
          </Row.Leading>
          <Row.Label>Back</Row.Label>
        </Row.Primary>
      </Row>
      <InputGroup variant="quiet" xstyle={styles.search}>
        <span {...props(styles.searchIcon)}>
          <Icon name="search" size="sm" />
        </span>
        <Input
          type="search"
          aria-label="Search Settings"
          autoComplete="off"
          spellCheck={false}
          placeholder="Search Settings"
          value={place.query}
          onValueChange={(query) => onPlace({ ...place, query })}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || place.query === "") return;
            event.preventDefault();
            onPlace({ ...place, query: "" });
          }}
        />
      </InputGroup>
      <div {...props(styles.navGroups)}>
        <div {...props(styles.navList)}>
          {categories.map((category) => {
            const selected = place.query.trim() === "" && category.id === place.category;

            return (
              <Row key={category.id} interactive selected={selected} xstyle={rail.navRow}>
                <Row.Primary
                  aria-current={selected ? "page" : undefined}
                  onClick={() => onPlace({ category: category.id, query: "" })}
                >
                  <Row.Leading xstyle={rail.navLeading}>
                    <Icon name={category.icon} size="sm" />
                  </Row.Leading>
                  <Row.Label>{category.title}</Row.Label>
                </Row.Primary>
              </Row>
            );
          })}
        </div>
        {categories.length === 0 && (
          <span {...props(text.sm, styles.emptyNavigation)}>No matching settings</span>
        )}
      </div>
    </nav>
  );
}

/** The settings' half of the card: the chosen category's sections, or what a search found. */
export function SettingsContent({
  catalog,
  settings,
  place,
}: {
  readonly catalog: SettingsCatalog;
  readonly settings: CodeSettings;
  readonly place: SettingsPlace;
}): ReactElement {
  const unlocked = useUnlocked(settings);
  const searching = place.query.trim() !== "";
  const category = catalog.find((each) => each.id === place.category) ?? catalog[0];
  const found = search(catalog, place.query, unlocked);
  const sections = searching
    ? groupBySection(found)
    : (category?.sections ?? [])
        .filter((section) => shows(section, unlocked))
        .map((section) => ({
          key: section.id,
          title: section.title,
          description: section.description,
          entries: section.entries.filter((entry) => shows(entry, unlocked)),
        }));

  return (
    <div data-nyte-scrollport="balanced" {...props(styles.content)}>
      <div {...props(styles.contentInner)}>
        <div {...props(styles.panel)}>
          <div {...props(styles.titleRow)}>
            <h1 {...props(settingsPatterns.pageTitle)}>
              {searching ? "Search Results" : (category?.title ?? "Settings")}
            </h1>
          </div>
          {searching && found.length === 0 && (
            <p {...props(settingsPatterns.sectionDescription)}>
              No setting matches “{place.query.trim()}”.
            </p>
          )}
          {sections.map((section) => (
            <SettingsSection
              key={section.key}
              title={section.title}
              description={section.description}
            >
              {section.entries.map((entry) => (
                <Control key={entry.id} entry={entry} settings={settings} />
              ))}
            </SettingsSection>
          ))}
        </div>
      </div>
    </div>
  );
}

function groupBySection(found: readonly Found[]) {
  const sections = new Map<
    string,
    { key: string; title: string; description: string; entries: SettingsEntry[] }
  >();

  for (const hit of found) {
    const key = `${hit.category.id}/${hit.section.id}`;
    const held = sections.get(key);

    if (held === undefined) {
      sections.set(key, {
        key,
        title: hit.section.title,
        description: where(hit),
        entries: [hit.entry],
      });
    } else {
      held.entries.push(hit.entry);
    }
  }

  return [...sections.values()];
}

function Control({
  entry,
  settings,
}: {
  readonly entry: SettingsEntry;
  readonly settings: CodeSettings;
}): ReactElement {
  const control = entry.control;
  const copy = { title: entry.title, description: entry.description };

  switch (control.kind) {
    case "switch":
      return <SwitchRow {...copy} setting={control.setting} />;
    case "choice":
      return <SelectRow {...copy} setting={control.setting} options={control.options} />;
    case "number":
      return <NumberRow {...copy} setting={control.setting} min={control.min} max={control.max} />;
    case "font":
      return <FontRow entry={entry} setting={control.setting} fonts={() => settings.fonts()} />;
    case "view":
      return <control.View entry={entry} />;
    default: {
      const exhaustive: never = control;

      return exhaustive;
    }
  }
}

function FontRow({
  entry,
  setting,
  fonts: listFonts,
}: {
  readonly entry: SettingsEntry;
  readonly setting: DeviceSetting<CodeFont>;
  readonly fonts: () => Promise<LocalFonts>;
}): ReactElement {
  const font = useDeviceSetting(setting);
  const [fonts, setFonts] = useState<LocalFonts | null>(null);

  useMountEffect(() => {
    void listFonts().then(setFonts);
  });

  return (
    <SettingsRow title={entry.title} description={entry.description} controlWidth="wide">
      <FontFamilySelect<CodeFont>
        label={entry.title}
        value={font}
        groups={fontSelectGroups(
          CODE_FONT_OPTIONS,
          fonts?.monospace ?? [],
          localFontFamily(font),
          localFontSelection,
          codeFontFamily,
          "Monospace",
        )}
        loading={fonts === null}
        onValueChange={(next) => setting.set(next)}
      />
    </SettingsRow>
  );
}
