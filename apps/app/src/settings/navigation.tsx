import { props } from "@stylexjs/stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { Link, useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { Row } from "@nyte-ai/ui/row";
import { chatListStyles as rail } from "../chat-list/chat-list.stylex.ts";
import { SETTINGS_PAGES } from "./pages.ts";
import type { PageInfo } from "./pages.ts";
import { usePlacedSettings } from "./plugin-settings.tsx";
import { customSection, settingsSectionGroups } from "../settings-sections/sections.ts";
import type { OpenSection } from "../settings-sections/sections.ts";
import { closeSettings } from "../settings-sections/return.ts";
import { settingsStyles as styles } from "../settings-rows/settings.stylex.ts";

export function SettingsNavigation({ section }: { readonly section: OpenSection }): ReactElement {
  const router = useRouter();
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

  const pages = [...usePlacedSettings().custom.keys()].filter(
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
      void router.navigate({
        to: "/settings/$section",
        params: { section: target },
        replace: true,
      });
    }
  };

  const pageRow = (
    to: OpenSection,
    icon: IconName,
    title: string,
    highlighted = false,
    prefetch?: () => void,
  ): ReactElement => (
    <Row
      key={to}
      interactive
      selected={section === to}
      xstyle={[rail.navRow, highlighted && section !== to && styles.navItemHighlighted]}
    >
      <Row.Primary
        render={<Link to="/settings/$section" params={{ section: to }} preload="render" replace />}
        aria-current={section === to ? "page" : undefined}
        onClick={() => setSearch("")}
        onPointerEnter={prefetch}
        onFocus={prefetch}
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
        <Row.Primary data-sidebar-return onClick={() => closeSettings(router)}>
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

              return pageRow(id, page.icon, page.title, index === highlighted, page.prefetch);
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
