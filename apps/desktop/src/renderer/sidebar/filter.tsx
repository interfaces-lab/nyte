import { create, props } from "@stylexjs/stylex";
import { FilterToggleIcon } from "@nyte-ai/ui/icon";
import { useState } from "react";
import type { ReactElement } from "react";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import type { IconName } from "@nyte-ai/ui/icon";
import { TaskMark } from "../shared/task-mark.tsx";
import { Toggle } from "@nyte-ai/ui/toggle";
import {
  amongOptions,
  clearSessionFilters,
  GROUPINGS,
  hasSessionFilters,
  SHOW_FIELDS,
  SORTS,
  STATUSES,
  toggleOption,
} from "@nyte-ai/sdk/view";
import type { SessionShowField, SessionStatus, SessionViewSettings } from "@nyte-ai/sdk/view";

const styles = create({
  trigger: { "--_ghost-layer": "none", "--_ghost-fill": "transparent" },
  popup: {
    width: "min(220px, var(--available-width))",
    minWidth: 0,
    maxWidth: "var(--available-width)",
  },
  groupHeading: { display: "flex", alignItems: "center" },
  groupLabel: { flex: 1 },
});

const SHOW_FIELD_ICONS = {
  updated: "clock",
} as const satisfies Readonly<Record<SessionShowField, IconName>>;

export const STATUS_LABELS = {
  "needs-you": "Needs You",
  working: "Working",
  stopped: "Stopped",
  draft: "Draft",
  settled: "Settled",
} as const satisfies Readonly<Record<SessionStatus, string>>;

const STATUS_ICONS = {
  "needs-you": undefined,
  working: undefined,
  stopped: "circle-ban",
  draft: "draft",
  settled: "checkmark",
} as const satisfies Readonly<Record<SessionStatus, IconName | undefined>>;

const STATUS_GROUPING = "status";

interface ViewMenuProps {
  readonly byStatus: boolean;
  readonly flat: boolean;
  readonly value: SessionViewSettings;
  readonly homeVisible: boolean;
  readonly onHomeVisibleChange: (visible: boolean) => void;
  readonly onByStatusChange: (byStatus: boolean) => void;
  readonly onChange: (value: SessionViewSettings) => void;
  readonly onCollapseAll: () => void;
  readonly query: string;
}

/** The sidebar's view menu: grouping, sort, shown fields and filters. Its lines narrow into a funnel while it is open or anything filters the list. */
export function ViewMenu({
  byStatus,
  flat,
  value,
  homeVisible,
  onHomeVisibleChange,
  onByStatusChange,
  onChange,
  onCollapseAll,
  query,
}: ViewMenuProps): ReactElement {
  const [open, setOpen] = useState(false);
  const filtersActive = hasSessionFilters(value);
  const filtering = filtersActive || query !== "";

  return (
    <Menu onOpenChange={setOpen}>
      <MenuTrigger
        render={
          <Toggle
            size="xs"
            iconOnly
            aria-label="Customize sidebar"
            pressed={filtering}
            xstyle={styles.trigger}
            onPressedChange={() => undefined}
          >
            <FilterToggleIcon open={open || filtering} />
          </Toggle>
        }
      />
      <MenuContent side="top" align="start" xstyle={styles.popup}>
        <MenuSub>
          <MenuSubTrigger icon="folder">Grouping</MenuSubTrigger>
          <MenuSubContent xstyle={styles.popup}>
            <MenuRadioGroup
              value={byStatus ? STATUS_GROUPING : value.grouping}
              onValueChange={(grouping) => {
                if (grouping === STATUS_GROUPING) {
                  onByStatusChange(true);
                  return;
                }
                if (!amongOptions(grouping, GROUPINGS)) return;
                onByStatusChange(false);
                onChange({ ...value, grouping });
              }}
            >
              <MenuRadioItem value="none" icon="list" closeOnClick={false}>
                None
              </MenuRadioItem>
              <MenuRadioItem value="repository" icon="folder" closeOnClick={false}>
                Project
              </MenuRadioItem>
              <MenuRadioItem value={STATUS_GROUPING} icon="status" closeOnClick={false}>
                Status
              </MenuRadioItem>
              <MenuRadioItem value="updated" icon="clock" closeOnClick={false}>
                Updated
              </MenuRadioItem>
            </MenuRadioGroup>
          </MenuSubContent>
        </MenuSub>
        <MenuSub>
          <MenuSubTrigger icon="chevron-up-down">Sort</MenuSubTrigger>
          <MenuSubContent xstyle={styles.popup}>
            <MenuRadioGroup
              value={value.sort}
              onValueChange={(sort) => {
                if (amongOptions(sort, SORTS)) onChange({ ...value, sort });
              }}
            >
              <MenuRadioItem value="created" icon="new-chat" closeOnClick={false}>
                Created
              </MenuRadioItem>
              <MenuRadioItem value="updated" icon="clock" closeOnClick={false}>
                Updated
              </MenuRadioItem>
              <MenuRadioItem value="status" icon="status" closeOnClick={false}>
                Status
              </MenuRadioItem>
            </MenuRadioGroup>
          </MenuSubContent>
        </MenuSub>
        <MenuSub>
          <MenuSubTrigger icon="eye">Show</MenuSubTrigger>
          <MenuSubContent xstyle={styles.popup}>
            <MenuCheckboxItem checked={homeVisible} onCheckedChange={onHomeVisibleChange}>
              Home
            </MenuCheckboxItem>
            <MenuSeparator />
            {SHOW_FIELDS.map((field) => (
              <MenuCheckboxItem
                key={field}
                icon={SHOW_FIELD_ICONS[field]}
                checked={value.show.includes(field)}
                onCheckedChange={(checked) =>
                  onChange({
                    ...value,
                    show: toggleOption(SHOW_FIELDS, value.show, field, checked),
                  })
                }
              >
                {field[0]?.toLocaleUpperCase() + field.slice(1)}
              </MenuCheckboxItem>
            ))}
          </MenuSubContent>
        </MenuSub>
        <MenuSeparator />
        <MenuGroup>
          <div {...props(styles.groupHeading)}>
            <MenuGroupLabel xstyle={styles.groupLabel}>Filters</MenuGroupLabel>
            {filtersActive && (
              <MenuItem
                layout="action"
                closeOnClick={false}
                onClick={() => onChange(clearSessionFilters(value))}
              >
                Reset
              </MenuItem>
            )}
          </div>
          <MenuSub>
            <MenuSubTrigger icon="status">Status</MenuSubTrigger>
            <MenuSubContent xstyle={styles.popup}>
              {STATUSES.map((status) => (
                <MenuCheckboxItem
                  key={status}
                  icon={STATUS_ICONS[status]}
                  checked={value.statuses.includes(status)}
                  leading={
                    status === "needs-you" ? (
                      <TaskMark state="waiting" />
                    ) : status === "working" ? (
                      <TaskMark state="working" />
                    ) : undefined
                  }
                  onCheckedChange={(checked) =>
                    onChange({
                      ...value,
                      statuses: toggleOption(STATUSES, value.statuses, status, checked),
                    })
                  }
                >
                  {STATUS_LABELS[status]}
                </MenuCheckboxItem>
              ))}
            </MenuSubContent>
          </MenuSub>
          <MenuCheckboxItem
            checked={value.archived}
            icon="archive"
            onCheckedChange={(archived) => onChange({ ...value, archived })}
          >
            Archived
          </MenuCheckboxItem>
        </MenuGroup>
        {!flat && (
          <>
            <MenuSeparator />
            <MenuItem icon="folder" onClick={onCollapseAll}>
              Collapse All Projects
            </MenuItem>
          </>
        )}
      </MenuContent>
    </Menu>
  );
}
