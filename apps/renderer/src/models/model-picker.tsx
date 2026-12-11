import type { ModelsView, StoreModel, StoreThinking } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import {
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
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { glyph, menu, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props, when } from "@stylexjs/stylex";
import { createContext, use, useState } from "react";
import type { ReactElement } from "react";
import {
  catalogFromModelsView,
  MODE_LABELS,
  MODEL_MODES,
  MODEL_THINKING_LEVELS,
  modelIcon,
  modelRefFor,
  modelTriggerLabel,
  pickerGroups,
  selectedModelOption,
  supportedModes,
  supportedThinkingLevel,
  THINKING_LABELS,
  thinkingLevelsFor,
  usageLine,
} from "./model-picker-state.ts";
import type {
  ModelMode,
  PickerCatalog,
  PickerModelOption,
  PickerProviderStatus,
} from "./model-picker-state.ts";

export interface ModelPickerChange {
  readonly option: PickerModelOption;
  readonly model: StoreModel;
  readonly thinkingLevel: StoreThinking;
  readonly modes: readonly ModelMode[];
}

export interface ModelPickerProps {
  readonly catalog?: PickerCatalog;
  readonly modelsView?: ModelsView;
  readonly current?: PickerModelOption | StoreModel;
  readonly thinkingLevel?: StoreThinking;
  readonly modes?: readonly ModelMode[];
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly onChange?: (change: ModelPickerChange) => void;
  readonly onSelectModel?: (
    model: StoreModel,
    thinking: StoreThinking,
    modes: readonly ModelMode[],
  ) => void;
  readonly onSelectThinking?: (thinking: StoreThinking) => void;
  readonly onToggleStarModel?: (model: StoreModel, starred: boolean) => void;
  readonly onManageProviders?: () => void;
}

interface Settings {
  readonly thinking: StoreThinking;
  readonly modes: readonly ModelMode[];
}

interface StoredModelSettings {
  readonly thinking?: StoreThinking;
  readonly fast?: boolean;
  readonly daybreak?: boolean;
}

const STORAGE_KEY = "nyte:model-settings:v1";

function parseStoredEntry(value: unknown): StoredModelSettings | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;

  const thinking =
    "thinking" in value && typeof value.thinking === "string"
      ? MODEL_THINKING_LEVELS.find((level) => level === value.thinking)
      : undefined;
  const fast = "fast" in value && typeof value.fast === "boolean" ? value.fast : undefined;
  const daybreak =
    "daybreak" in value && typeof value.daybreak === "boolean" ? value.daybreak : undefined;

  return {
    ...(thinking === undefined ? {} : { thinking }),
    ...(fast === undefined ? {} : { fast }),
    ...(daybreak === undefined ? {} : { daybreak }),
  };
}

function readStoredSettings(): Readonly<Record<string, StoredModelSettings>> {
  if (typeof window === "undefined" || window.localStorage === undefined) return {};

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);

    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);

    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};

    const result: Record<string, StoredModelSettings> = {};

    for (const [key, value] of Object.entries(parsed)) {
      const entry = parseStoredEntry(value);

      if (entry !== undefined) result[key] = entry;
    }

    return result;
  } catch {
    return {};
  }
}

function writeStoredSettings(next: Readonly<Record<string, StoredModelSettings>>): void {
  if (typeof window === "undefined" || window.localStorage === undefined) return;

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    void 0;
  }
}

const FADE = "linear-gradient(to left, transparent 15px, black 35px)";

const COMPACT = new Intl.NumberFormat("en", { notation: "compact" });

const MODEL_WIDTH = `min(${menu.modelWidth}, var(--available-width))`;

const PARAMETER_WIDTH = `min(${menu.parameterWidth}, var(--available-width))`;

const styles = create({
  trigger: { maxWidth: "100%", flexShrink: 1 },
  name: { minWidth: 0 },
  triggerDetail: {
    display: "var(--_model-detail-display, inline)",
    flexShrink: 0,
    color: role.contentSecondary,
    whiteSpace: "nowrap",
  },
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
  glass: { display: "inline-flex" },
  groupLabel: { marginInlineStart: `calc(${menu.itemPaddingInline} - ${space.s1_5})` },
  list: { marginInline: `calc(${menu.padding} * -1)` },
  scroll: {
    flex: "1 1 auto",
    minHeight: 0,
    paddingInlineStart: menu.padding,
    paddingInlineEnd: `calc(${menu.padding} + ${space.s2})`,
    overflowY: "auto",
    overscrollBehavior: "contain",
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
  line: { display: "block", overflow: "hidden", whiteSpace: "nowrap" },
  lineFade: {
    maskImage: {
      default: "none",
      [when.ancestor("[data-highlighted]")]: FADE,
      [when.ancestor("[data-popup-open]")]: FADE,
    },
  },
  lineFadeAlways: { maskImage: FADE },
  detail: { color: role.contentTertiary },
  marks: { display: "inline-flex", alignItems: "center", gap: space.s2_5 },
  mark: { display: "inline-flex" },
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
  sub: { width: PARAMETER_WIDTH, minWidth: PARAMETER_WIDTH, maxWidth: PARAMETER_WIDTH },
  card: { width: menu.parameterWidth },
  cardBody: { display: "flex", flexDirection: "column", gap: space.s2 },
  cardHead: { display: "flex", flexDirection: "column", gap: space.s0_5 },
  cardName: { fontWeight: type.weightMedium },
  cardLine: { color: role.contentSecondary },
  cardMeta: { color: role.contentTertiary },
});

export const ComposerPicker = createContext<
  | { readonly keyShortcuts: string; readonly editor: () => HTMLElement | null | undefined }
  | undefined
>(undefined);

interface OrderWhenOpened {
  readonly catalog: PickerCatalog;
  readonly current: PickerModelOption | undefined;
}

export function ModelPicker({
  catalog: catalogProp,
  modelsView,
  current: currentProp,
  thinkingLevel,
  modes = [],
  disabled = false,
  loading = false,
  open: openProp,
  onOpenChange,
  onChange,
  onSelectModel,
  onSelectThinking,
  onToggleStarModel,
  onManageProviders,
}: ModelPickerProps): ReactElement {
  const composer = use(ComposerPicker);
  const [saved, setSaved] = useState<Readonly<Record<string, StoredModelSettings>>>(() =>
    readStoredSettings(),
  );
  const [ownOpen, setOwnOpen] = useState(false);
  const open = openProp ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [order, setOrder] = useState<OrderWhenOpened>();

  const catalog = catalogProp ?? catalogFromModelsView(modelsView);
  const current =
    currentProp === undefined
      ? undefined
      : "key" in currentProp
        ? currentProp
        : selectedModelOption(catalog?.models ?? [], currentProp)?.option;

  if (open && order === undefined && catalog !== undefined) setOrder({ catalog, current });

  const level = supportedThinkingLevel(current, thinkingLevel);
  const active = current === undefined ? [] : supportedModes(current, modes);
  const label = modelTriggerLabel(current, level, active);
  const live = new Map(catalog?.models.map((option) => [option.key, option]));
  const groups = order === undefined ? [] : pickerGroups(order.catalog, order.current, query);

  const settingsFor = (option: PickerModelOption): Settings => {
    if (option.key === current?.key) return { thinking: level, modes: active };
    const stored = saved[option.key];

    return {
      thinking: supportedThinkingLevel(option, stored?.thinking),
      modes: supportedModes(
        option,
        MODEL_MODES.filter((mode) => stored?.[mode] === true),
      ),
    };
  };

  const choose = (option: PickerModelOption, next: Settings): void => {
    const updated: Readonly<Record<string, StoredModelSettings>> = {
      ...saved,
      [option.key]: {
        thinking: next.thinking,
        fast: next.modes.includes("fast"),
        daybreak: next.modes.includes("daybreak"),
      },
    };
    setSaved(updated);
    writeStoredSettings(updated);

    const model = modelRefFor(option, next.modes);
    onChange?.({ option, model, thinkingLevel: next.thinking, modes: next.modes });
    onSelectModel?.(model, next.thinking, next.modes);

    if (option.key === current?.key && next.thinking !== level) {
      onSelectThinking?.(next.thinking);
    }
  };

  return (
    <MenuFilterProvider filter={null} autoHighlight value={query} onValueChange={setQuery}>
      <Menu
        open={open}
        onOpenChange={(next) => {
          setOpen(next);

          if (!next) setEditing(null);
        }}
        onOpenChangeComplete={(next) => {
          if (!next) setOrder(undefined);
        }}
      >
        <MenuTrigger
          render={
            <Button
              size="sm"
              disabled={disabled}
              loading={loading}
              aria-keyshortcuts={composer?.keyShortcuts}
              aria-description={`Model: ${[label.name, label.detail].filter(Boolean).join(", ")}`}
              xstyle={styles.trigger}
            >
              <span {...props(truncate, styles.name)}>{label.name}</span>
              {label.detail !== undefined && (
                <span {...props(styles.triggerDetail)}>{label.detail}</span>
              )}
              <Icon name="chevron-down" size="2xs" />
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
            <span aria-hidden="true" {...props(styles.glass)}>
              <Icon name="search" size="sm" />
            </span>
            <MenuInput aria-label="Search models" placeholder="Search models" />
          </div>
          <MenuSeparator />
          <MenuList xstyle={styles.list}>
            <div data-nyte-scrollport {...props(styles.scroll)}>
              {groups.length === 0 && <Empty catalog={catalog} query={query} />}
              {groups.map((group) => (
                <MenuGroup key={group.id}>
                  {groups.length > 1 && (
                    <MenuGroupLabel xstyle={styles.groupLabel}>
                      {group.disconnected ? `${group.label} · Not connected` : group.label}
                    </MenuGroupLabel>
                  )}
                  {group.options.map((placed) => {
                    const option = live.get(placed.key) ?? placed;

                    return (
                      <ModelRow
                        key={option.key}
                        option={option}
                        providers={catalog?.providers}
                        current={option.key === current?.key}
                        settings={settingsFor(option)}
                        editing={editing === option.key}
                        peeks={editing === null}
                        onEditing={(next) => {
                          setEditing(next ? option.key : null);

                          if (next) choose(option, settingsFor(option));
                        }}
                        onPick={() => {
                          choose(option, settingsFor(option));
                          setOpen(false);
                        }}
                        onChange={(next) => choose(option, next)}
                        onToggleStar={
                          onToggleStarModel === undefined
                            ? undefined
                            : (starred) =>
                                onToggleStarModel(
                                  { provider: option.provider, id: option.id },
                                  starred,
                                )
                        }
                      />
                    );
                  })}
                </MenuGroup>
              ))}
            </div>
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
  readonly catalog: PickerCatalog | undefined;
  readonly query: string;
}): ReactElement {
  const connected = catalog?.providers.some((provider) => provider.configured) ?? false;

  const [title, hint] =
    query.trim() !== ""
      ? [`No models match "${query.trim()}"`]
      : catalog === undefined
        ? ["No models available"]
        : connected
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
  providers,
  current,
  settings,
  editing,
  peeks,
  onEditing,
  onPick,
  onChange,
  onToggleStar,
}: {
  readonly option: PickerModelOption;
  readonly providers: readonly PickerProviderStatus[] | undefined;
  readonly current: boolean;
  readonly settings: Settings;
  readonly editing: boolean;
  readonly peeks: boolean;
  readonly onEditing: (open: boolean) => void;
  readonly onPick: () => void;
  readonly onChange: (next: Settings) => void;
  readonly onToggleStar?: (starred: boolean) => void;
}): ReactElement {
  const levels = thinkingLevelsFor(option);
  const offered = option.availableModes;
  const starred = option.listing === "favorite";
  const defaults: Settings = { thinking: supportedThinkingLevel(option, undefined), modes: [] };
  const moved = settings.thinking !== defaults.thinking || settings.modes.length !== 0;
  const detail = modelTriggerLabel(option, settings.thinking, settings.modes).detail;

  const marks = (
    <span aria-hidden="true" {...props(styles.marks)}>
      {moved && (
        <span data-row-reset {...props(styles.mark, styles.reset)}>
          <Icon name="refresh" size="xs" />
        </span>
      )}
      {current && (
        <span {...props(styles.mark, moved && styles.hideOnHighlight)}>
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
        const target = details.event.target;
        const pressed = next && details.reason === "trigger-press" && target instanceof Element;

        if (pressed && target.closest("[data-row-edit]") === null) {
          details.cancel();

          if (target.closest("[data-row-reset]") === null) onPick();
          else onChange(defaults);
        } else {
          onEditing(next);
        }
      }}
    >
      <PreviewCard>
        <PreviewCardTrigger
          delay={600}
          closeDelay={0}
          render={<MenuSubTrigger openOnHover={false} icon={modelIcon(option)} meta={marks} />}
        >
          <span {...props(styles.line, current ? styles.lineFadeAlways : styles.lineFade)}>
            {option.name}
            {detail !== undefined && <span {...props(styles.detail)}> {detail}</span>}
            {current && <span {...props(srOnly)}>, current</span>}
          </span>
        </PreviewCardTrigger>
        {peeks && (
          <PreviewCardContent side="right" align="start" sideOffset={14} xstyle={styles.card}>
            <ModelCard option={option} providers={providers} settings={settings} />
          </PreviewCardContent>
        )}
      </PreviewCard>
      <MenuSubContent sideOffset={2} xstyle={styles.sub}>
        {levels.length > 1 && (
          <>
            <MenuGroup>
              <MenuGroupLabel>Effort</MenuGroupLabel>
              <MenuRadioGroup
                value={settings.thinking}
                onValueChange={(value) => {
                  const thinking = levels.find((entry) => entry === value);

                  if (thinking !== undefined) onChange({ ...settings, thinking });
                }}
              >
                {levels.map((entry) => (
                  <MenuRadioItem key={entry} value={entry} closeOnClick={false} layout="plain">
                    {THINKING_LABELS[entry]}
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
          disabled={onToggleStar === undefined}
          onClick={() => onToggleStar?.(!starred)}
        >
          {starred ? "Unstar" : "Star"}
        </MenuItem>
      </MenuSubContent>
    </MenuSub>
  );
}

export function ModelCard({
  option,
  providers,
  settings,
}: {
  readonly option: PickerModelOption;
  readonly providers: readonly PickerProviderStatus[] | undefined;
  readonly settings: Settings;
}): ReactElement {
  const usage = usageLine(providers, option);

  const reasoning =
    thinkingLevelsFor(option).length > 1
      ? ` · ${THINKING_LABELS[settings.thinking]} effort`
      : option.agent
        ? " · Sets its own reasoning"
        : "";

  return (
    <div {...props(styles.cardBody)}>
      <span {...props(styles.cardHead)}>
        <span {...props(styles.cardName)}>{option.name}</span>
        {usage !== undefined && <span {...props(text.sm, styles.cardLine)}>{usage}</span>}
      </span>
      <span {...props(text.sm, styles.cardMeta)}>
        {COMPACT.format(option.contextWindow)} context window{reasoning}
      </span>
    </div>
  );
}
