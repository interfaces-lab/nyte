import { props } from "@stylexjs/stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { useRef, useState } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { Row } from "@nyte-ai/ui/row";
import { sidebarStyles as rail } from "../sidebar/sidebar.stylex.ts";
import {
  SETTINGS_SECTIONS as SETTINGS_PAGES,
  customSection,
  settingsSectionGroups,
} from "./sections.ts";
import type { OpenSection, SectionInfo as PageInfo } from "./sections.ts";
import { settingsStyles as styles } from "./settings.stylex.ts";

export function SettingsNavigation({
  section,
  customPages,
  onSection,
  onClose,
}: {
  readonly section: OpenSection;
  /** The pages the server's settings named, in the order first named. */
  readonly customPages: readonly string[];
  readonly onSection: (section: OpenSection) => void;
  readonly onClose: () => void;
}): ReactElement {
  const sectionGroups = settingsSectionGroups();
  const searchRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const [highlight, setHighlight] = useState(0);

  const query = search.trim().toLocaleLowerCase();

  const results =
    query === ""
      ? undefined
      : sectionGroups.flat().filter((id) => {
          const { title, keywords } = SETTINGS_PAGES[id];

          return (
            title.toLocaleLowerCase().includes(query) ||
            keywords.some((keyword) => keyword.includes(query))
          );
        });

  const highlighted = results === undefined ? undefined : Math.min(highlight, results.length - 1);
  const groups = results === undefined ? sectionGroups : [results];

  const pages = customPages.filter(
    (title) => query === "" || title.toLocaleLowerCase().includes(query),
  );

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      setSearch("");
      searchRef.current?.blur();

      return;
    }

    if (results === undefined || results.length === 0 || highlighted === undefined) return;

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      setHighlight((current) => (current + delta + results.length) % results.length);

      return;
    }

    if (event.key === "Enter") {
      const target = results[highlighted];

      if (target === undefined) return;
      event.preventDefault();
      setSearch("");
      onSection(target);
    }
  };

  const pageRow = (
    to: OpenSection,
    icon: IconName,
    title: string,
    highlighted = false,
  ): ReactElement => (
    <Row
      key={to}
      interactive
      selected={section === to}
      xstyle={[rail.navRow, highlighted && section !== to && styles.navItemHighlighted]}
    >
      <Row.Primary
        aria-current={section === to ? "page" : undefined}
        onClick={() => {
          setSearch("");
          onSection(to);
        }}
      >
        <Row.Leading xstyle={rail.navLeading}>
          <Icon name={icon} size="sm" />
        </Row.Leading>
        <Row.Label>{title}</Row.Label>
      </Row.Primary>
    </Row>
  );

  return (
    <div {...props(styles.navigation)}>
      <Row interactive xstyle={[rail.navRow, styles.back]}>
        <Row.Primary data-sidebar-return onClick={onClose}>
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
          ref={searchRef}
          type="search"
          aria-label="Search Settings"
          autoComplete="off"
          spellCheck={false}
          placeholder="Search Settings"
          value={search}
          onValueChange={(value) => {
            setSearch(value);
            setHighlight(0);
          }}
          onKeyDown={onSearchKeyDown}
        />
      </InputGroup>
      <div {...props(styles.navGroups)}>
        {groups.map((group) => (
          <div key={group[0] ?? "no-matches"} {...props(styles.navList)}>
            {group.map((id, index) => {
              const page: PageInfo = SETTINGS_PAGES[id];

              return pageRow(id, page.icon, page.title, index === highlighted);
            })}
          </div>
        ))}
        {pages.length > 0 && (
          <div {...props(styles.navList)}>
            {pages.map((title) => pageRow(customSection(title), "cube", title))}
          </div>
        )}
        {results?.length === 0 && pages.length === 0 && (
          <span {...props(text.sm, styles.emptyNavigation)}>No matching settings</span>
        )}
      </div>
    </div>
  );
}
