import { props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";
import { customizeStyles as styles } from "./customize.stylex.ts";

export function revealLabel(platform: string): string {
  if (platform === "darwin") return "Reveal in Finder";

  return platform === "win32" ? "Reveal in File Explorer" : "Open Containing Folder";
}

/** A titled list: the title, where its entries live, and the list's own actions at the end. */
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
      <div role="list" {...props(settingsPatterns.group)}>
        {children}
      </div>
    </section>
  );
}

/** What the page says instead of a list: nothing yet, nothing that matches, or why it couldn't load. */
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

export function ListLoading(): ReactElement {
  return (
    <div aria-busy="true" aria-label="Loading" {...props(settingsPatterns.group)}>
      {["first", "second", "third"].map((key) => (
        <div key={key} {...props(settingsPatterns.row)}>
          <div {...props(styles.loadingLine)} />
        </div>
      ))}
    </div>
  );
}
