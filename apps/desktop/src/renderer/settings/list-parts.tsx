import { props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import { Button } from "@nyte-ai/ui/button";
import { Card } from "@nyte-ai/ui/card";
import { Icon } from "@nyte-ai/ui/icon";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";
import { listPageStyles as styles } from "./list-page.stylex.ts";

/** True when the search is empty or one of the candidates holds it, ignoring case. */
export function matchesSearch(term: string, candidates: readonly (string | undefined)[]): boolean {
  const needle = term.toLowerCase();

  return (
    needle === "" ||
    candidates.some((candidate) => candidate?.toLowerCase().includes(needle) === true)
  );
}

/** The row above a page's list: what picks the list, its search field, and the page's action. */
export function PageToolbar({
  start,
  label,
  search,
  onSearch,
  action,
}: {
  readonly start?: ReactNode;
  readonly label: string;
  readonly search: string;
  readonly onSearch: (search: string) => void;
  readonly action: ReactNode;
}): ReactElement {
  return (
    <div {...props(styles.toolbar)}>
      {start}
      <div {...props(styles.toolbarEnd)}>
        <InputGroup variant="quiet" xstyle={styles.search}>
          <span {...props(styles.searchIcon)}>
            <Icon name="search" size="sm" />
          </span>
          <Input
            type="search"
            aria-label={label}
            autoComplete="off"
            spellCheck={false}
            placeholder="Search"
            value={search}
            onValueChange={onSearch}
          />
        </InputGroup>
        {action}
      </div>
    </div>
  );
}

/** A titled card of list rows, with the folder it lists and its actions in the heading. */
export function Section({
  title,
  path,
  actions,
  children,
}: {
  readonly title: string;
  readonly path?: string;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <section aria-label={title} {...props(styles.section)}>
      <div {...props(styles.sectionHeader)}>
        <h2 {...props(settingsPatterns.sectionTitle, styles.sectionTitle)}>{title}</h2>
        {path !== undefined && (
          <span title={path} {...props(text.sm, truncate, styles.sectionPath)}>
            {path}
          </span>
        )}
        <span {...props(styles.spacer)} />
        {actions}
      </div>
      <Card role="list" variant="filled" padding={0} gap={0} xstyle={settingsPatterns.groupClip}>
        {children}
      </Card>
    </section>
  );
}

/** What a list says when it has nothing to show, or why it couldn't be read. */
export function Empty({
  title,
  children,
  action,
  alert = false,
}: {
  readonly title: string;
  readonly children?: ReactNode;
  readonly action?: ReactNode;
  readonly alert?: boolean;
}): ReactElement {
  return (
    <div role={alert ? "alert" : undefined} {...props(styles.empty)}>
      <p {...props(text.base, styles.emptyTitle)}>{title}</p>
      {children !== undefined && <p {...props(text.base, styles.emptyText)}>{children}</p>}
      {action}
    </div>
  );
}

/** Why a list couldn't be read, with Try Again. */
export function ReadFailure({
  title,
  message,
  onRetry,
}: {
  readonly title: string;
  readonly message: string;
  readonly onRetry: () => void;
}): ReactElement {
  return (
    <Empty
      alert
      title={title}
      action={
        <Button size="sm" variant="outline" onClick={onRetry}>
          Try Again
        </Button>
      }
    >
      {message}
    </Empty>
  );
}

/** Placeholder rows while a list loads. */
export function ListLoading(): ReactElement {
  return (
    <Card
      aria-busy="true"
      aria-label="Loading"
      variant="filled"
      padding={0}
      gap={0}
      xstyle={settingsPatterns.groupClip}
    >
      {["first", "second", "third"].map((key) => (
        <div key={key} {...props(settingsPatterns.row)}>
          <div {...props(styles.loadingLine)} />
        </div>
      ))}
    </Card>
  );
}
