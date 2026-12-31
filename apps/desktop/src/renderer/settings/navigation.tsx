import { Icon } from "@nyte-ai/ui/icon";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { Row } from "@nyte-ai/ui/row";
import { intent } from "@nyte-ai/ui/surface-theme";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import { sidebarStyles as rail } from "../chrome/sidebar.stylex.ts";
import { sidebar } from "../theme/schema.stylex.ts";
import { NyteAppIcon } from "./app-icon.tsx";
import type { NavigationEntry, NavigationGroup, SettingsSection } from "./sections.ts";
import { STATUS_LABEL } from "./server-state.ts";
import type { ServerStatus } from "./server-state.ts";

const styles = create({
  navigation: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    paddingBlockStart: space.s0_5,
    userSelect: "none",
  },
  search: {
    gap: sidebar.rowGap,
    paddingInline: sidebar.rowPaddingInline,
    flexShrink: 0,
  },
  searchIcon: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: sidebar.iconSlot,
    flexShrink: 0,
    color: role.contentTertiary,
  },
  groups: {
    display: "flex",
    flexDirection: "column",
    gap: space.s5,
    minHeight: 0,
    paddingBlock: space.s5,
    overflowY: "auto",
  },
  group: { display: "flex", flexDirection: "column", gap: sidebar.listGap },
  serverLeading: { width: space.s8 },
  serverLabel: { fontWeight: type.weightMedium },
  highlighted: { "--_row-fill": role.fillTertiary, color: role.contentPrimary },
  attention: {
    width: 6,
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: role.contentSecondary,
  },
  empty: {
    margin: 0,
    paddingInline: sidebar.rowPaddingInline,
    color: role.contentSecondary,
  },
});

/** The Settings window's sidebar: its pages by group, a search over them, and attention dots. */
export function SettingsNavigation({
  section,
  navigation,
  serverStatus,
  attention,
  onSection,
}: {
  readonly section: SettingsSection | undefined;
  readonly navigation: readonly NavigationGroup[];
  readonly serverStatus: ServerStatus;
  readonly attention: readonly SettingsSection[];
  readonly onSection: (section: SettingsSection) => void;
}): ReactElement {
  const searchRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const [highlight, setHighlight] = useState(0);
  const query = search.trim().toLocaleLowerCase();
  const results =
    query === ""
      ? undefined
      : navigation
          .flatMap((group) => group.entries)
          .filter(
            ({ title, keywords }) =>
              title.toLocaleLowerCase().includes(query) ||
              keywords.some((keyword) => keyword.includes(query)),
          );
  const highlighted =
    results === undefined || results.length === 0
      ? undefined
      : Math.min(highlight, results.length - 1);

  const open = (to: SettingsSection): void => {
    setSearch("");
    onSection(to);
  };

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      setSearch("");
      searchRef.current?.blur();

      return;
    }

    if (results === undefined || highlighted === undefined) return;

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;

      setHighlight((highlighted + step + results.length) % results.length);

      return;
    }

    const target = results[highlighted];

    if (event.key === "Enter" && target !== undefined) {
      event.preventDefault();
      open(target.to);
    }
  };

  const pageRow = (entry: NavigationEntry, lit: boolean): ReactElement => {
    const current = section === entry.to;

    if (entry.to === "server" && results === undefined) {
      return (
        <Row
          key={entry.to}
          size="lg"
          interactive
          selected={current}
          xstyle={[text.base, rail.navRow]}
        >
          <Row.Primary aria-current={current ? "page" : undefined} onClick={() => open(entry.to)}>
            <Row.Leading xstyle={styles.serverLeading}>
              <NyteAppIcon />
            </Row.Leading>
            <Row.Body>
              <Row.Label xstyle={styles.serverLabel}>{entry.title}</Row.Label>
              <Row.Description>{STATUS_LABEL[serverStatus]}</Row.Description>
            </Row.Body>
          </Row.Primary>
        </Row>
      );
    }

    return (
      <Row
        key={entry.to}
        interactive
        selected={current}
        xstyle={[text.base, rail.navRow, lit && !current && styles.highlighted]}
      >
        <Row.Primary aria-current={current ? "page" : undefined} onClick={() => open(entry.to)}>
          <Row.Leading xstyle={rail.navLeading}>
            <Icon name={entry.icon} size="sm" />
          </Row.Leading>
          <Row.Label>{entry.title}</Row.Label>
          {attention.includes(entry.to) && (
            <Row.Meta>
              <span aria-hidden="true" {...props(intent.warning, styles.attention)} />
              <span {...props(srOnly)}>, needs attention</span>
            </Row.Meta>
          )}
        </Row.Primary>
      </Row>
    );
  };

  return (
    <nav aria-label="Settings" {...props(styles.navigation)}>
      <InputGroup variant="quiet" size="lg" xstyle={styles.search}>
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
      <div {...props(styles.groups)}>
        {results === undefined ? (
          navigation.map((group) => (
            <div key={group.name} data-nav-group={group.name} {...props(styles.group)}>
              {group.entries.map((entry) => pageRow(entry, false))}
            </div>
          ))
        ) : results.length === 0 ? (
          <p {...props(text.base, styles.empty)}>No matching settings</p>
        ) : (
          <div {...props(styles.group)}>
            {results.map((entry, index) => pageRow(entry, index === highlighted))}
          </div>
        )}
      </div>
    </nav>
  );
}
