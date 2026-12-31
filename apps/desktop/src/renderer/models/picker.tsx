import { create, props, when } from "@stylexjs/stylex";
import { createContext, use, useState } from "react";
import type { ReactElement } from "react";
import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import {
  MENU_COLLISION,
  Menu,
  MenuContent,
  MenuFilterProvider,
  MenuGroup,
  MenuGroupLabel,
  MenuInput,
  MenuItem,
  MenuList,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuSwitchItem,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { PreviewCard, PreviewCardContent, PreviewCardTrigger } from "@nyte-ai/ui/preview-card";
import { ScrollArea } from "@nyte-ai/ui/scroll-area";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { gap, glyph, menu, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import type { ModelCatalog, ModelOption, ModelMode, ModelThinkingLevel } from "@nyte-ai/sdk/view";
import {
  availableModes,
  MODE_LABELS,
  MODEL_MODES,
  modelTriggerLabel,
  pickerGroups,
  runsOwnLoop,
  supportedModes,
  supportedThinkingLevel,
  THINKING_LABELS,
  thinkingLevelsFor,
  usageLine,
} from "@nyte-ai/sdk/view";
import { modelSettings } from "./saved-settings.ts";
import { usePersisted } from "../lib/persisted.ts";
import { modelIcon, pickerOrder } from "./picker-state.ts";

export interface ModelPickerChange {
  readonly option: ModelOption;
  readonly thinkingLevel: ModelThinkingLevel;
  readonly modes: readonly ModelMode[];
}

interface Settings {
  readonly thinking: ModelThinkingLevel;
  readonly modes: readonly ModelMode[];
}

const FADE = "linear-gradient(to left, transparent 15px, black 35px)";

const COMPACT = new Intl.NumberFormat(undefined, { notation: "compact" });

const MODEL_WIDTH = `min(${menu.modelWidth}, var(--available-width))`;

const PARAMETER_WIDTH = `min(${menu.parameterWidth}, var(--available-width))`;

const styles = create({
  inline: { display: "inline-flex" },
  trigger: { maxWidth: "100%", flexShrink: 1 },
  triggerLabel: { display: "flex", minWidth: 0 },
  triggerName: { minWidth: 0 },
  triggerDetail: {
    display: "var(--_model-detail-display, inline)",
    flexShrink: 0,
    maxWidth: "60%",
    color: role.contentSecondary,
  },
  chevron: { display: "inline-flex", flexShrink: 0, color: role.contentTertiary },
  popup: {
    width: MODEL_WIDTH,
    minWidth: MODEL_WIDTH,
    maxWidth: MODEL_WIDTH,
    maxHeight: `min(${menu.maxHeight}, var(--available-height))`,
    overflowY: "hidden",
    "--nyte-menu-meta-min-width": "0px",
  },
  search: {
    display: "grid",
    flexShrink: 0,
    gridTemplateColumns: `${glyph.sm} minmax(0, 1fr)`,
    alignItems: "center",
    columnGap: menu.itemGap,
    paddingInline: menu.itemPaddingInline,
    color: role.contentTertiary,
  },
  groupLabel: { marginInlineStart: `calc(${menu.itemPaddingInline} - ${space.s1_5})` },
  list: { marginInline: `calc(${menu.padding} * -1)` },
  scroll: {
    flex: "1 1 auto",
    paddingInline: menu.padding,
  },
  footer: { paddingInline: menu.padding },
  empty: {
    display: "flex",
    flexDirection: "column",
    gap: space.s0_5,
    paddingInline: menu.itemPaddingInline,
    paddingBlock: space.s2,
    color: role.contentSecondary,
  },
  name: { display: "block", overflow: "hidden", whiteSpace: "nowrap" },
  nameFade: {
    maskImage: {
      default: "none",
      [when.ancestor("[data-highlighted]")]: FADE,
      [when.ancestor("[data-popup-open]")]: FADE,
    },
  },
  nameFadeAlways: { maskImage: FADE },
  detail: { color: role.contentTertiary },
  marks: { display: "inline-flex", alignItems: "center", gap: space.s2_5 },
  reset: {
    display: { default: "none", [when.ancestor("[data-highlighted]")]: "inline-flex" },
    transform: "scaleX(-1)",
  },
  hideOnHighlight: {
    display: { default: "inline-flex", [when.ancestor("[data-highlighted]")]: "none" },
  },
  edit: {
    display: {
      default: "none",
      [when.ancestor("[data-highlighted]")]: "inline",
      [when.ancestor("[data-popup-open]")]: "inline",
    },
  },
  settings: { width: PARAMETER_WIDTH, minWidth: PARAMETER_WIDTH, maxWidth: PARAMETER_WIDTH },
  card: { width: `min(${menu.width}, var(--available-width))` },
  cardBody: { display: "flex", flexDirection: "column", gap: space.s2, overflowWrap: "anywhere" },
  cardHead: { display: "flex", flexDirection: "column", gap: gap.text },
  cardName: { fontWeight: type.weightMedium },
  cardLine: { color: role.contentSecondary },
  cardMeta: { color: role.contentTertiary },
});

export const ComposerPicker = createContext<
  { readonly editor: () => HTMLElement | null | undefined } | undefined
>(undefined);

export const ManageProviders = createContext<(() => void) | undefined>(undefined);

interface Opened {
  readonly catalog: ModelCatalog;
  readonly current: ModelOption | undefined;
}

export function ModelPicker({
  catalog,
  current,
  thinkingLevel,
  modes,
  disabled = false,
  loading = false,
  triggerLabel,
  onChange,
  onStar,
}: {
  catalog: ModelCatalog | undefined;
  current: ModelOption | undefined;
  thinkingLevel: ModelThinkingLevel | undefined;
  modes: readonly ModelMode[];
  disabled?: boolean;
  loading?: boolean;
  triggerLabel?: string | undefined;
  onChange: (change: ModelPickerChange) => void;
  onStar?: (option: ModelOption, starred: boolean) => void;
}): ReactElement {
  const composer = use(ComposerPicker);
  const onManageProviders = use(ManageProviders);
  const saved = usePersisted(modelSettings);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [edited, setEdited] = useState<string | null>(null);
  const [opened, setOpened] = useState<Opened>();

  if (open && opened === undefined && catalog !== undefined) {
    setOpened({ catalog: pickerOrder(catalog, current), current });
  }

  const thinking = supportedThinkingLevel(current, thinkingLevel);
  const active = current === undefined ? [] : supportedModes(current, modes);
  const label = modelTriggerLabel(current, thinking, active);
  const live = new Map(catalog?.models.map((option) => [option.key, option]));
  const groups = opened === undefined ? [] : pickerGroups(opened.catalog, opened.current, query);

  const settingsFor = (option: ModelOption): Settings => {
    if (option.key === current?.key) return { thinking, modes: active };
    const stored = saved[option.key];

    return {
      thinking: supportedThinkingLevel(option, stored?.thinking),
      modes: supportedModes(
        option,
        MODEL_MODES.filter((mode) => stored?.[mode] === true),
      ),
    };
  };

  const change = (option: ModelOption, next: Settings) => {
    modelSettings.set({
      ...saved,
      [option.key]: {
        thinking: next.thinking,
        fast: next.modes.includes("fast"),
        daybreak: next.modes.includes("daybreak"),
        ultracode: next.modes.includes("ultracode"),
      },
    });

    if (option.key === current?.key) pick(option, next);
  };

  const pick = (option: ModelOption, next: Settings) =>
    onChange({ option, thinkingLevel: next.thinking, modes: next.modes });

  if (
    current === undefined &&
    onManageProviders !== undefined &&
    catalog !== undefined &&
    catalog.providers.length > 0 &&
    catalog.models.length === 0
  ) {
    return (
      <Button
        variant="ghost"
        size="sm"
        icon="plus"
        disabled={disabled}
        xstyle={styles.trigger}
        onClick={onManageProviders}
      >
        Add Provider
      </Button>
    );
  }

  return (
    <MenuFilterProvider filter={null} autoHighlight value={query} onValueChange={setQuery}>
      <Menu
        open={open}
        onOpenChange={(next) => {
          setOpen(next);

          if (!next) setEdited(null);
        }}
        onOpenChangeComplete={(next) => {
          if (!next) setOpened(undefined);
        }}
      >
        <MenuTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled}
              loading={loading}
              aria-description={`Model: ${[label.name, label.detail].filter(Boolean).join(", ")}`}
              xstyle={styles.trigger}
            >
              <span {...props(styles.triggerLabel)}>
                <span {...props(truncate, styles.triggerName)}>{triggerLabel ?? label.name}</span>
                {triggerLabel === undefined && label.detail !== undefined && (
                  <span {...props(truncate, styles.triggerDetail)}>{`\u00A0${label.detail}`}</span>
                )}
              </span>
              <span {...props(styles.chevron)}>
                <Icon name="chevron-down" size="2xs" />
              </span>
            </Button>
          }
        />
        <MenuContent
          aria-label="Model"
          side="top"
          sideOffset={6}
          finalFocus={composer?.editor}
          xstyle={styles.popup}
        >
          <div {...props(styles.search)}>
            <span aria-hidden="true" {...props(styles.inline)}>
              <Icon name="search" size="sm" />
            </span>
            <MenuInput aria-label="Search models" placeholder="Search models" />
          </div>
          <MenuSeparator />
          <MenuList xstyle={styles.list}>
            <ScrollArea gutter="none" xstyle={styles.scroll}>
              {groups.length === 0 && <Empty catalog={catalog} query={query.trim()} />}
              {groups.map((group) => (
                <MenuGroup key={group.id}>
                  {groups.length > 1 && (
                    <MenuGroupLabel xstyle={styles.groupLabel}>
                      {group.disconnected ? `${group.label} · Not connected` : group.label}
                    </MenuGroupLabel>
                  )}
                  {group.options.map((placed) => {
                    const option = live.get(placed.key) ?? placed;
                    const settings = settingsFor(option);

                    return (
                      <ModelRow
                        key={option.key}
                        option={option}
                        current={option.key === current?.key}
                        settings={settings}
                        editing={edited === option.key}
                        peeks={edited === null}
                        providers={catalog?.providers}
                        onEditing={(next) => setEdited(next ? option.key : null)}
                        onPick={() => {
                          pick(option, settings);
                          setOpen(false);
                        }}
                        onChange={(next) => change(option, next)}
                        onStar={onStar}
                      />
                    );
                  })}
                </MenuGroup>
              ))}
            </ScrollArea>
            {onManageProviders !== undefined && (
              <div {...props(styles.footer)}>
                <MenuSeparator />
                <MenuItem variant="quiet" icon="settings" onClick={onManageProviders}>
                  Manage Providers…
                </MenuItem>
              </div>
            )}
          </MenuList>
        </MenuContent>
      </Menu>
    </MenuFilterProvider>
  );
}

function Empty({
  catalog,
  query,
}: {
  readonly catalog: ModelCatalog | undefined;
  readonly query: string;
}): ReactElement {
  const [title, hint] =
    query !== ""
      ? [`No models match “${query}”`]
      : catalog?.connected !== true
        ? ["No models available"]
        : catalog.providers.some((provider) => provider.configured)
          ? ["Every model is hidden", "Enable models in Settings › Providers."]
          : ["No providers connected", "Connect a provider in Settings › Providers."];

  return (
    <div {...props(text.sm, styles.empty)}>
      <span {...props(text.base)}>{title}</span>
      {hint !== undefined && <span>{hint}</span>}
    </div>
  );
}

function ModelRow({
  option,
  current,
  settings,
  editing,
  peeks,
  providers,
  onEditing,
  onPick,
  onChange,
  onStar,
}: {
  readonly option: ModelOption;
  readonly current: boolean;
  readonly settings: Settings;
  readonly editing: boolean;
  readonly peeks: boolean;
  readonly providers: readonly ModelsProvider[] | undefined;
  readonly onEditing: (open: boolean) => void;
  readonly onPick: () => void;
  readonly onChange: (next: Settings) => void;
  readonly onStar: ((option: ModelOption, starred: boolean) => void) | undefined;
}): ReactElement {
  const levels = thinkingLevelsFor(option);
  const offered = availableModes(option.info);
  const starred = option.listing === "favorite";
  const defaults: Settings = { thinking: supportedThinkingLevel(option, undefined), modes: [] };
  const moved = settings.thinking !== defaults.thinking || settings.modes.length !== 0;
  const { detail } = modelTriggerLabel(option, settings.thinking, settings.modes);

  const marks = (
    <span aria-hidden="true" {...props(styles.marks)}>
      {moved && (
        <span data-row-reset {...props(styles.inline, styles.reset)}>
          <Icon name="refresh" size="xs" />
        </span>
      )}
      {current && (
        <span {...props(styles.inline, moved && styles.hideOnHighlight)}>
          <Icon name="checkmark" size="2xs" />
        </span>
      )}
      <span data-row-edit {...props(styles.edit)}>
        Edit
      </span>
    </span>
  );

  return (
    <MenuSub
      open={editing}
      onOpenChange={(next, details) => {
        if (!next && details.reason === "sibling-open") {
          details.cancel();

          return;
        }

        const target = details.event.target;
        const pressed = details.reason === "trigger-press" && target instanceof Element;

        if (!pressed || target.closest("[data-row-edit]") !== null) {
          onEditing(next);

          return;
        }

        details.cancel();

        if (target.closest("[data-row-reset]") === null) onPick();
        else onChange(defaults);
      }}
    >
      <PreviewCard>
        <PreviewCardTrigger
          delay={600}
          closeDelay={0}
          render={<MenuSubTrigger openOnHover={false} icon={modelIcon(option)} meta={marks} />}
        >
          <span {...props(styles.name, current ? styles.nameFadeAlways : styles.nameFade)}>
            {option.name}
            {detail !== undefined && <span {...props(styles.detail)}> {detail}</span>}
            {current && <span {...props(srOnly)}>, current</span>}
          </span>
        </PreviewCardTrigger>
        {peeks && (
          <PreviewCardContent
            side="right"
            align="start"
            sideOffset={6}
            collisionAvoidance={MENU_COLLISION}
            xstyle={styles.card}
          >
            <ModelCard option={option} settings={settings} providers={providers} />
          </PreviewCardContent>
        )}
      </PreviewCard>
      <MenuSubContent collisionAvoidance={MENU_COLLISION} xstyle={styles.settings}>
        {levels.length > 1 && (
          <>
            <MenuGroup>
              <MenuGroupLabel>Effort</MenuGroupLabel>
              <MenuRadioGroup
                value={settings.thinking}
                onValueChange={(thinking: ModelThinkingLevel) =>
                  onChange({ ...settings, thinking })
                }
              >
                {levels.map((level) => (
                  <MenuRadioItem key={level} value={level} closeOnClick={false} layout="plain">
                    {THINKING_LABELS[level]}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuGroup>
            <MenuSeparator />
          </>
        )}
        {offered.map((mode) => (
          <MenuSwitchItem
            key={mode}
            layout="plain"
            closeOnClick={false}
            checked={settings.modes.includes(mode)}
            onCheckedChange={(checked) =>
              onChange({
                ...settings,
                modes: MODEL_MODES.filter((entry) =>
                  entry === mode ? checked : settings.modes.includes(entry),
                ),
              })
            }
          >
            {MODE_LABELS[mode]}
          </MenuSwitchItem>
        ))}
        {offered.length !== 0 && <MenuSeparator />}
        <MenuItem
          layout="plain"
          closeOnClick={false}
          disabled={!moved}
          onClick={() => onChange(defaults)}
        >
          Reset to Default
        </MenuItem>
        {onStar !== undefined && (
          <MenuItem layout="plain" closeOnClick={false} onClick={() => onStar(option, !starred)}>
            {starred ? "Unstar" : "Star"}
          </MenuItem>
        )}
      </MenuSubContent>
    </MenuSub>
  );
}

function ModelCard({
  option,
  settings,
  providers,
}: {
  readonly option: ModelOption;
  readonly settings: Settings;
  readonly providers: readonly ModelsProvider[] | undefined;
}): ReactElement {
  const usage = usageLine(providers, option);

  const meta = [];
  if (option.contextWindow > 0) meta.push(`${COMPACT.format(option.contextWindow)} context window`);
  if (thinkingLevelsFor(option).length > 1) {
    meta.push(`${THINKING_LABELS[settings.thinking]} effort`);
  } else if (runsOwnLoop(option.kind)) {
    meta.push("Sets its own reasoning");
  }

  return (
    <div {...props(styles.cardBody)}>
      <span {...props(styles.cardHead)}>
        <span {...props(styles.cardName)}>{option.name}</span>
        {usage !== undefined && <span {...props(text.sm, styles.cardLine)}>{usage}</span>}
      </span>
      {meta.length > 0 && <span {...props(text.sm, styles.cardMeta)}>{meta.join(" · ")}</span>}
    </div>
  );
}
