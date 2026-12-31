import { Button } from "@nyte-ai/ui/button";
import { Input } from "@nyte-ai/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { sidebarStyles as styles } from "../chrome/sidebar.stylex.ts";
import { composes } from "../lib/composing.ts";
import { usePersisted } from "../lib/persisted.ts";
import { hostsBridge } from "../lib/hosts-bridge.ts";
import { showHostDialog } from "../hosts/dialogs.tsx";
import { PairHostDialog } from "../hosts/pair-host-dialog.tsx";
import { ViewMenu } from "./filter.tsx";
import { useChatListContext, useFlatList } from "./hooks.ts";
import { preferences } from "./sidebar-view.ts";

/** The foot of the sidebar: the view menu with the Filter field beside it, New Chat in Folder and, where hosts can pair, New Host. */
export function SidebarFooter({
  query,
  onQueryChange,
  onOpenFolder,
}: {
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly onOpenFolder: () => void;
}): ReactElement {
  const bridge = hostsBridge();

  return (
    <div {...props(styles.footer)}>
      <FilterRow query={query} onQueryChange={onQueryChange} />
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              iconOnly
              icon="folder-add"
              aria-label="New chat in folder"
              onClick={onOpenFolder}
            />
          }
        />
        <TooltipContent side="top">New Chat in Folder…</TooltipContent>
      </Tooltip>
      {bridge !== undefined && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                iconOnly
                icon="imac"
                aria-label="Pair with a host"
                onClick={() =>
                  showHostDialog((close) => <PairHostDialog bridge={bridge} onClose={close} />)
                }
              />
            }
          />
          <TooltipContent side="top" align="end">
            Pair with a Host…
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}

function FilterRow({
  query,
  onQueryChange,
}: {
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
}): ReactElement {
  const view = usePersisted(preferences.sidebarView);
  const homeVisible = usePersisted(preferences.homeVisible);
  const byStatus = usePersisted(preferences.byStatus);
  const flat = useFlatList();
  const { entries } = useChatListContext();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const open = hovered || focused || query !== "";

  return (
    <div
      role="search"
      data-open={open ? "" : undefined}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      {...props(styles.filterArea)}
    >
      <span aria-hidden {...props(styles.filterPill, open && styles.filterPillOpen)} />
      <ViewMenu
        byStatus={byStatus}
        flat={flat}
        value={view}
        homeVisible={homeVisible}
        onHomeVisibleChange={preferences.homeVisible.set}
        onByStatusChange={preferences.byStatus.set}
        onChange={preferences.sidebarView.set}
        onCollapseAll={() =>
          preferences.sidebarFolded.set(
            entries.map((entry) => (entry.kind === "home" ? null : entry.id)),
          )
        }
        query={query}
      />
      <span {...props(styles.filterReveal, open && styles.filterRevealOpen)}>
        <Input
          type="text"
          variant="ghost"
          size="sm"
          xstyle={styles.filterInput}
          aria-label="Filter chats"
          placeholder="Filter"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onValueChange={onQueryChange}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || composes(event.nativeEvent)) return;
            event.stopPropagation();
            if (query === "") event.currentTarget.blur();
            else onQueryChange("");
          }}
        />
        {query !== "" && (
          <Button
            size="xs"
            iconOnly
            icon="close"
            aria-label="Clear Filter"
            onClick={() => onQueryChange("")}
          />
        )}
      </span>
    </div>
  );
}
