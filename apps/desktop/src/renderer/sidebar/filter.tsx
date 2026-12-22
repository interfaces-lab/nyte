import { create, props } from "@stylexjs/stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { Icon } from "@nyte-ai/ui/icon";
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
import { Button } from "@nyte-ai/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { Toggle } from "@nyte-ai/ui/toggle";
import {
  amongOptions,
  clearSessionFilters,
  ENVIRONMENTS,
  GROUPINGS,
  hasSessionFilters,
  SHOW_FIELDS,
  SORTS,
  STATUSES,
  toggleOption,
} from "@nyte-ai/sdk/view";
import type {
  SessionEnvironment,
  SessionShowField,
  SessionStatus,
  SessionViewSettings,
} from "@nyte-ai/sdk/view";

const styles = create({
  controls: { display: "inline-flex", alignItems: "center", gap: space.s2, flexShrink: 0 },
  statusToggle: { position: "relative", display: "inline-flex" },
  needing: {
    position: "absolute",
    insetBlockStart: space.s0_5,
    insetInlineEnd: space.s0_5,
    width: space.s2,
    height: space.s2,
    borderRadius: radius.pill,
    backgroundColor: role.contentAccent,
    boxShadow: `0 0 0 ${space.s0_5} ${role.bgChrome}`,
    pointerEvents: "none",
  },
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

const ENVIRONMENT_ICONS = {
  cloud: "cloud",
  local: "computer",
} as const satisfies Readonly<Record<SessionEnvironment, IconName>>;

const STATUS_ICONS = {
  "needs-you": undefined,
  working: undefined,
  stopped: "circle-ban",
  draft: "draft",
  settled: "checkmark",
} as const satisfies Readonly<Record<SessionStatus, IconName | undefined>>;

interface WorkspaceControlsProps {
  readonly byStatus: boolean;
  /** How many chats need the person, which the toggle marks while the list shows projects. */
  readonly needing: number;
  readonly onByStatusChange: (byStatus: boolean) => void;
  readonly value: SessionViewSettings;
  readonly homeVisible: boolean;
  readonly onHomeVisibleChange: (visible: boolean) => void;
  readonly onChange: (value: SessionViewSettings) => void;
  readonly onOpenFolder: (() => void) | undefined;
  readonly onCollapseAll: () => void;
}

export function WorkspaceControls({
  byStatus,
  needing,
  onByStatusChange,
  value,
  homeVisible,
  onHomeVisibleChange,
  onChange,
  onOpenFolder,
  onCollapseAll,
}: WorkspaceControlsProps): ReactElement {
  const filtersActive = hasSessionFilters(value);
  const marked = needing > 0 && !byStatus;

  return (
    <span {...props(styles.controls)}>
      <span {...props(styles.statusToggle)}>
        <Tooltip>
          <TooltipTrigger
            render={
              <Toggle
                size="sm"
                iconOnly
                icon="eye"
                aria-label={
                  marked
                    ? `Show by status, ${String(needing)} ${needing === 1 ? "chat needs" : "chats need"} you`
                    : "Show by status"
                }
                pressed={byStatus}
                onPressedChange={onByStatusChange}
              />
            }
          />
          <TooltipContent side="bottom" align="end">
            {byStatus ? "Show by Project" : "Show by Status"}
          </TooltipContent>
        </Tooltip>
        {marked && <span aria-hidden {...props(intent.primary, styles.needing)} />}
      </span>
      <Menu>
        <MenuTrigger
          render={
            <Toggle
              size="sm"
              iconOnly
              aria-label="Customize sidebar"
              pressed={filtersActive}
              onPressedChange={() => undefined}
            >
              <Icon name="filters" size="sm" />
            </Toggle>
          }
        />
        <MenuContent side="bottom" align="start" xstyle={styles.popup}>
          {!byStatus && (
            <MenuSub>
              <MenuSubTrigger icon="folder">Grouping</MenuSubTrigger>
              <MenuSubContent xstyle={styles.popup}>
                <MenuRadioGroup
                  value={value.grouping}
                  onValueChange={(grouping) => {
                    if (amongOptions(grouping, GROUPINGS)) onChange({ ...value, grouping });
                  }}
                >
                  <MenuRadioItem value="none" icon="list" closeOnClick={false}>
                    None
                  </MenuRadioItem>
                  <MenuRadioItem value="repository" icon="folder" closeOnClick={false}>
                    Project
                  </MenuRadioItem>
                  <MenuRadioItem value="updated" icon="clock" closeOnClick={false}>
                    Updated
                  </MenuRadioItem>
                  <MenuRadioItem value="environment" icon="globe" closeOnClick={false}>
                    Environment
                  </MenuRadioItem>
                </MenuRadioGroup>
              </MenuSubContent>
            </MenuSub>
          )}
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
            <MenuSub>
              <MenuSubTrigger icon="globe">Environment</MenuSubTrigger>
              <MenuSubContent xstyle={styles.popup}>
                {ENVIRONMENTS.map((environment) => (
                  <MenuCheckboxItem
                    key={environment}
                    icon={ENVIRONMENT_ICONS[environment]}
                    checked={value.environments.includes(environment)}
                    onCheckedChange={(checked) =>
                      onChange({
                        ...value,
                        environments: toggleOption(
                          ENVIRONMENTS,
                          value.environments,
                          environment,
                          checked,
                        ),
                      })
                    }
                  >
                    {environment === "cloud" ? "Cloud" : "Local"}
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
          {!byStatus && (
            <>
              <MenuSeparator />
              <MenuItem icon="folder" onClick={onCollapseAll}>
                Collapse All Projects
              </MenuItem>
            </>
          )}
        </MenuContent>
      </Menu>
      {onOpenFolder !== undefined && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="sm"
                iconOnly
                aria-label="Open folder"
                onClick={onOpenFolder}
                title={undefined}
              >
                <Icon name="folder-add" size="sm" />
              </Button>
            }
          />
          <TooltipContent side="bottom" align="end">
            Open Folder
          </TooltipContent>
        </Tooltip>
      )}
    </span>
  );
}
