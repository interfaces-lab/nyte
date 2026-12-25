import { useEffect, useEffectEvent, useReducer, useRef, useState } from "react";
import type { ReactNode } from "react";
import { I18nManager, Pressable, StyleSheet, View } from "react-native";
import type { LayoutRectangle } from "react-native";
import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { css, html } from "react-strict-dom";
import { Host, Toggle, VStack } from "@expo/ui/swift-ui";
import { disabled as disabledModifier, frame, tint } from "@expo/ui/swift-ui/modifiers";
import { useTurnsFeed } from "@nyte-ai/sdk/react";
import type { IdChat, ModelsProvider, StoreThinking as ThinkingLevel } from "@nyte-ai/sdk/server";
import {
  availableModes,
  chatModelChoice,
  MODE_LABELS,
  modelRefFor,
  modelTriggerLabel,
  pickerGroups,
  supportedThinkingLevel,
  THINKING_LABELS,
  thinkingLevelsFor,
} from "@nyte-ai/sdk/view";
import type { ModelChoice, ModelMode, ModelOption } from "@nyte-ai/sdk/view";
import { describeError } from "../computers/connection.ts";
import { useHost, useHostUnavailable } from "../computers/host-context.tsx";
import { providerTitle } from "../settings/model-listing.ts";
import { Card } from "../ui/card.tsx";
import { ChosenTint } from "../ui/chosen-tint.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { haptic } from "../ui/haptics.ts";
import { Inset, useScreenInsets } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { SearchField } from "../ui/search-field.tsx";
import {
  cards,
  iconSizes,
  opacities,
  radii,
  sizes,
  space,
  textStyles,
  textTones,
  tokens,
  useTheme,
} from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { EffortDots, EffortSlider } from "./effort-slider.tsx";
import { useStartChoice } from "./drafts.ts";
import { pickReducer, rememberedChoice, rememberModels, shownChoice } from "./model-choice.ts";
import { chosenModel, useModels } from "./remote-models.ts";
import type { ModelsRead } from "./remote-models.ts";
import { Text } from "@nyte-ai/ui/text";

export type ModelPickerTarget =
  | { readonly kind: "start" }
  | { readonly kind: "chat"; readonly chat: IdChat };

const PAGE_SLIDE = { duration: 320, easing: Easing.out(Easing.cubic) } as const;

const WHEEL_FADE = {
  distance: [0, 0.4, 0.9],
  opacity: [1, 1, 0.2],
  scale: [1, 1, 0.82],
} as const;

export function ModelPickerScreen({ target }: { target: ModelPickerTarget }) {
  const reduced = useReducedMotion();
  const insets = useScreenInsets();
  const models = useModels();
  const { choice, away, failure, choose } = useModelChoice(target, models);
  const records = useHost().store.records;
  const [fromWheel, setFromWheel] = useState(false);
  const shown = chosenModel(models, choice);
  const model = shown.option;
  const levels = thinkingLevelsFor(model);
  const offered = model === undefined ? [] : availableModes(model.info);
  const adjustable = levels.length > 1 || offered.length > 0;
  const effort = fromWheel && adjustable;
  const back = fromWheel ? () => setFromWheel(false) : router.back;
  const [width, setWidth] = useState(0);
  const [pinnedOnPick, setPinnedOnPick] = useState<ModelOption>();
  const pageProgress = useSharedValue(effort ? 1 : 0);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- drives page slide independently of container width so rotation/resizing snaps instead of sliding
  useEffect(() => {
    const goal = effort ? 1 : 0;
    pageProgress.set(reduced ? goal : withTiming(goal, PAGE_SLIDE));
  }, [effort, reduced, pageProgress]);

  const pinned = pinnedOnPick ?? model;
  const thinking = supportedThinkingLevel(model, shown.thinking);
  const title = levels.length > 1 ? "Effort" : "Modes";

  const pick = (next: ModelChoice) => {
    rememberModels(records, shown, chosenModel(models, next));
    choose(next);
  };

  const pages = useAnimatedStyle(() => {
    const direction = I18nManager.isRTL ? 1 : -1;

    return { transform: [{ translateX: direction * pageProgress.get() * width }] };
  });

  const refusal = away === undefined ? undefined : `Can't change the model. ${away}`;
  const notice = refusal ?? failure;

  return (
    <View
      style={[sheet.window, { paddingTop: insets.top }]}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      onAccessibilityEscape={back}
    >
      <Stack.Screen options={{ title: effort ? title : "Model" }} />
      <Stack.Toolbar placement={fromWheel ? "left" : "right"}>
        <Stack.Toolbar.Button
          icon={fromWheel ? "chevron.left" : "xmark"}
          accessibilityLabel={fromWheel ? "Back to models" : "Close"}
          onPress={back}
        />
      </Stack.Toolbar>
      {notice === undefined ? null : <Notice text={notice} />}
      <Animated.View style={[sheet.pages, { width: width * 2 }, pages]}>
        <View
          style={[sheet.page, { width }]}
          accessibilityElementsHidden={effort}
          importantForAccessibility={effort ? "no-hide-descendants" : "auto"}
        >
          <ModelsPage
            models={models}
            pinned={pinned}
            selected={model}
            thinking={thinking}
            levels={levels}
            modes={shown.modes}
            inactive={refusal !== undefined}
            bottomInset={insets.bottom}
            onPick={(next) => {
              haptic("selection");
              setPinnedOnPick(pinned);
              pick(rememberedChoice(records, next));
            }}
            onOpenEffort={
              adjustable
                ? () => {
                    haptic("selection");
                    setFromWheel(true);
                  }
                : undefined
            }
          />
        </View>
        <View
          style={[sheet.page, { width, paddingBottom: insets.bottom }]}
          accessibilityElementsHidden={!effort}
          importantForAccessibility={effort ? "auto" : "no-hide-descendants"}
        >
          {model === undefined || choice === undefined ? null : (
            <html.div style={[styles.effort, refusal !== undefined && styles.disabled]}>
              {levels.length < 2 ? null : (
                <EffortLevel
                  key={model.key}
                  levels={levels}
                  level={thinking}
                  disabled={refusal !== undefined}
                  onChange={(level) => pick({ ...choice, thinking: level })}
                />
              )}
              {offered.length === 0 ? null : (
                <ModeSwitches
                  offered={offered}
                  on={shown.modes}
                  disabled={refusal !== undefined}
                  onChange={(modes) => pick({ ...choice, model: modelRefFor(model, modes) })}
                />
              )}
            </html.div>
          )}
        </View>
      </Animated.View>
    </View>
  );
}

function Notice({ text }: { text: string }) {
  return (
    <Inset>
      <Text size="base" tone="danger" tabular role="alert" style={styles.notice}>
        {text}
      </Text>
    </Inset>
  );
}

function ModelsPage({
  models,
  pinned,
  selected,
  thinking,
  levels,
  modes,
  inactive,
  bottomInset,
  onPick,
  onOpenEffort,
}: {
  models: ModelsRead;
  pinned: ModelOption | undefined;
  selected: ModelOption | undefined;
  thinking: ThinkingLevel;
  levels: readonly ThinkingLevel[];
  modes: readonly ModelMode[];
  inactive: boolean;
  bottomInset: number;
  onPick: (model: ModelOption) => void;
  onOpenEffort: (() => void) | undefined;
}) {
  const theme = useTheme();
  const [search, setSearch] = useState("");

  if (models.kind === "loading") {
    return (
      <html.div style={styles.loading} role="status">
        <Loader size={iconSizes.status} color={theme.secondaryLabel} />
        <Text size="base" tone="secondary" tabular>
          Loading models…
        </Text>
      </html.div>
    );
  }

  if (models.kind === "failed") {
    return (
      <Unavailable
        title="Couldn't load models"
        description={models.message}
        systemImage="exclamationmark.triangle"
      />
    );
  }

  const catalog = models.catalog;

  if (catalog.models.length === 0) {
    return (
      <Unavailable
        title="No models available"
        description="Enable a model on your Mac, then come back."
        systemImage="cpu"
      />
    );
  }

  const wheel = pickerGroups(catalog, pinned, search).flatMap((group) => group.options);

  return (
    <View style={sheet.fill}>
      <Inset>
        <html.div style={styles.search}>
          <SearchField
            value={search}
            onValueChange={setSearch}
            placeholder="Search models"
            autoFocus={false}
          />
        </html.div>
      </Inset>
      {wheel.length === 0 ? (
        <Inset>
          <Text size="base" tone="secondary" tabular style={styles.caption}>
            {search.trim() === ""
              ? "Every model is hidden. Show some in Settings › Models."
              : "No models match that."}
          </Text>
        </Inset>
      ) : (
        <ModelWheel
          models={wheel}
          chosen={selected}
          holdsChosen={search.trim() === ""}
          bottomInset={bottomInset}
          renderRow={(model) =>
            model.key === selected?.key ? (
              <ChosenModelRow
                model={model}
                thinking={thinking}
                levels={levels}
                modes={modes}
                onOpenEffort={onOpenEffort}
              />
            ) : (
              <ModelRow
                model={model}
                provider={providerLabel(catalog.providers, model)}
                inactive={inactive}
                onPress={() => onPick(model)}
              />
            )
          }
        />
      )}
    </View>
  );
}

function providerLabel(providers: readonly ModelsProvider[], model: ModelOption): string {
  const provider = providers.find((entry) => entry.id === model.provider);

  return provider === undefined ? model.provider : providerTitle(provider, ", ");
}

function ModelWheel({
  models,
  chosen,
  holdsChosen,
  bottomInset,
  renderRow,
}: {
  models: readonly ModelOption[];
  chosen: ModelOption | undefined;
  holdsChosen: boolean;
  bottomInset: number;
  renderRow: (model: ModelOption) => ReactNode;
}) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const scroller = useAnimatedRef<Animated.ScrollView>();
  const scroll = useSharedValue(0);
  const viewport = useSharedValue(0);
  const [height, setHeight] = useState(0);
  const rows = useRef(new Map<string, LayoutRectangle>());
  const centred = useRef(false);
  const chosenKey = chosen?.key;
  const rest = Math.max(0, (height - sizes.wheelChoice) / 2);

  const onScroll = useAnimatedScrollHandler((event) => {
    scroll.set(event.contentOffset.y);
  });

  const centre = () => {
    const row = chosenKey === undefined ? undefined : rows.current.get(chosenKey);

    if (row === undefined || height === 0 || !holdsChosen) return;

    scroller.current?.scrollTo({
      y: Math.max(0, row.y + row.height / 2 - height / 2),
      animated: centred.current && !reduced,
    });

    centred.current = true;
  };

  const centreOnLayoutChange = useEffectEvent(() => centre());

  // oxlint-disable-next-line nyte-code/no-direct-effect -- re-centres the chosen model once the viewport height or selection settles
  useEffect(() => {
    if (height > 0 && holdsChosen) centreOnLayoutChange();
  }, [height, chosenKey, holdsChosen]);

  return (
    <View style={sheet.fill}>
      <Inset grow>
        <View
          style={[
            sheet.card,
            {
              backgroundColor: theme.groupedCard,
              marginBottom: Math.max(bottomInset, space.gutter),
            },
          ]}
        >
          <Animated.ScrollView
            ref={scroller}
            style={sheet.fill}
            onScroll={onScroll}
            scrollEventThrottle={16}
            contentInsetAdjustmentBehavior="never"
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            onLayout={(event) => {
              const next = event.nativeEvent.layout.height;

              viewport.set(next);
              setHeight(next);
            }}
          >
            <html.div style={styles.wheel}>
              <View style={{ height: rest }} />
              {models.map((model) => {
                const key = model.key;

                return (
                  <WheelItem
                    key={key}
                    scroll={scroll}
                    viewport={viewport}
                    onLayout={(layout) => {
                      rows.current.set(key, layout);

                      if (key === chosenKey) centre();
                    }}
                  >
                    {renderRow(model)}
                  </WheelItem>
                );
              })}
              <View style={{ height: rest }} />
            </html.div>
          </Animated.ScrollView>
        </View>
      </Inset>
    </View>
  );
}

function WheelItem({
  scroll,
  viewport,
  onLayout,
  children,
}: {
  scroll: SharedValue<number>;
  viewport: SharedValue<number>;
  onLayout: (layout: LayoutRectangle) => void;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const top = useSharedValue(0);
  const tall = useSharedValue(0);

  const fade = useAnimatedStyle(() => {
    const half = viewport.get() / 2;

    if (reduced || half === 0 || tall.get() === 0) return {};

    const distance = Math.abs(top.get() + tall.get() / 2 - scroll.get() - half) / half;
    return {
      opacity: interpolate(distance, WHEEL_FADE.distance, WHEEL_FADE.opacity, Extrapolation.CLAMP),
      transform: [
        {
          scale: interpolate(distance, WHEEL_FADE.distance, WHEEL_FADE.scale, Extrapolation.CLAMP),
        },
      ],
    };
  });

  return (
    <Animated.View
      style={[sheet.item, fade]}
      onLayout={(event) => {
        const layout = event.nativeEvent.layout;

        top.set(layout.y);
        tall.set(layout.height);
        onLayout(layout);
      }}
    >
      {children}
    </Animated.View>
  );
}

function ChosenModelRow({
  model,
  thinking,
  levels,
  modes,
  onOpenEffort,
}: {
  model: ModelOption;
  thinking: ThinkingLevel;
  levels: readonly ThinkingLevel[];
  modes: readonly ModelMode[];
  onOpenEffort: (() => void) | undefined;
}) {
  const graded = levels.length > 1;
  const label =
    modelTriggerLabel(model, thinking, modes).detail ??
    (graded ? THINKING_LABELS[thinking] : "Modes");
  const body = (
    <>
      <ChosenTint />
      <html.span style={[textStyles.title, styles.name]}>{model.name}</html.span>
      {onOpenEffort === undefined ? null : (
        <html.div style={styles.chip}>
          {graded ? <EffortDots count={levels.length} index={levels.indexOf(thinking)} /> : null}
          <html.span style={[textStyles.chipLabel, styles.chipLabel]}>{label}</html.span>
          <Glyph name="chevron.right" size="chevron" tone="tertiaryLabel" />
        </html.div>
      )}
    </>
  );

  if (onOpenEffort === undefined) {
    return (
      <html.div aria-label={`${model.name}, chosen`} style={[styles.row, styles.chosen]}>
        {body}
      </html.div>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${model.name}, chosen, ${graded ? "effort " : ""}${label}`}
      accessibilityHint={graded ? "Sets how hard it thinks" : "Turns its modes on or off"}
      accessibilityState={{ selected: true }}
      onPress={onOpenEffort}
    >
      {({ pressed }) => (
        <html.div style={[styles.row, styles.chosen, pressed && styles.pressed]}>{body}</html.div>
      )}
    </Pressable>
  );
}

function ModelRow({
  model,
  provider,
  inactive,
  onPress,
}: {
  model: ModelOption;
  provider: string;
  inactive: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${model.name}, ${provider}`}
      accessibilityState={{ disabled: inactive }}
      disabled={inactive}
      onPress={onPress}
    >
      {({ pressed }) => (
        <html.div style={[styles.row, pressed && styles.pressed]}>
          <html.span style={[textStyles.rowLabel, textTones.secondaryLabel, styles.name]}>
            {model.name}
          </html.span>
        </html.div>
      )}
    </Pressable>
  );
}

function EffortLevel({
  levels,
  level,
  disabled,
  onChange,
}: {
  levels: readonly ThinkingLevel[];
  level: ThinkingLevel;
  disabled: boolean;
  onChange: (level: ThinkingLevel) => void;
}) {
  const [preview, setPreview] = useState<ThinkingLevel>();
  const shown = preview ?? level;

  return (
    <Card>
      <html.div style={styles.effortStage}>
        <html.span style={[textStyles.effortValue, styles.effortValue]}>
          {THINKING_LABELS[shown]}
        </html.span>
        <EffortSlider
          count={levels.length}
          index={levels.indexOf(shown)}
          label={THINKING_LABELS[shown]}
          disabled={disabled}
          onPreview={(index) => setPreview(levels[index])}
          onChange={(index) => {
            setPreview(undefined);
            const next = levels[index];

            if (next !== undefined && !disabled && next !== level) onChange(next);
          }}
        />
      </html.div>
    </Card>
  );
}

function ModeSwitches({
  offered,
  on,
  disabled,
  onChange,
}: {
  offered: readonly ModelMode[];
  on: readonly ModelMode[];
  disabled: boolean;
  onChange: (modes: readonly ModelMode[]) => void;
}) {
  const theme = useTheme();

  return (
    <Card>
      <html.div style={styles.modes}>
        <Host matchContents={{ vertical: true }}>
          <VStack
            spacing={space.control}
            modifiers={[disabledModifier(disabled), tint(theme.accent)]}
          >
            {offered.map((mode) => (
              <Toggle
                key={mode}
                label={MODE_LABELS[mode]}
                isOn={on.includes(mode)}
                onIsOnChange={(next) =>
                  onChange(next ? [...on, mode] : on.filter((entry) => entry !== mode))
                }
                modifiers={[frame({ minHeight: sizes.target })]}
              />
            ))}
          </VStack>
        </Host>
      </html.div>
    </Card>
  );
}

const sheet = StyleSheet.create({
  window: { flex: 1, overflow: "hidden" },
  pages: { flex: 1, flexDirection: "row" },
  page: { flex: 1 },
  fill: { flex: 1 },
  card: {
    flex: 1,
    borderRadius: radii.groupedCard,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  item: { transformOrigin: I18nManager.isRTL ? "right center" : "left center" },
});

const styles = css.create({
  notice: { margin: 0, paddingBottom: space.control, textAlign: "start" },
  loading: {
    display: "flex",
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: space.glyphLabel,
    paddingTop: space.section,
  },
  search: { display: "flex", paddingBottom: space.control },
  wheel: {
    display: "flex",
    flexDirection: "column",
    gap: space.glyphLabel,
    paddingInline: space.glyphLabel,
  },
  row: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    minHeight: sizes.wheelRow,
    paddingInline: space.sheet + cards.headerGap,
  },
  chosen: {
    position: "relative",
    minHeight: sizes.wheelChoice,
    paddingInlineStart: sizes.chipPadding - cards.selectedRing,
    paddingInlineEnd: space.slot - cards.selectedRing,
    borderWidth: cards.selectedRing,
    borderStyle: "solid",
    borderColor: tokens.accent,
    borderRadius: radii.card,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  name: { flexGrow: 1, flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
  chip: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 4,
    minWidth: 0,
    gap: space.control,
    minHeight: sizes.effortChip,
    paddingInlineStart: space.slot,
    paddingInlineEnd: space.control,
    borderRadius: radii.capsule,
    borderCurve: "continuous",
    backgroundColor: tokens.chipOnFill,
  },
  chipLabel: { flexShrink: 1, minWidth: 0, lineClamp: 1 },
  caption: { margin: 0, paddingTop: space.slot, textAlign: "center" },
  effort: {
    display: "flex",
    flexDirection: "column",
    gap: space.gutter,
    paddingTop: space.control,
  },
  effortStage: {
    display: "flex",
    flexDirection: "column",
    gap: space.turn,
    paddingTop: space.turn,
    paddingInline: space.gutter,
    paddingBottom: space.gutter,
  },
  modes: { paddingBlock: space.control, paddingInline: space.gutter },
  effortValue: { textAlign: "center" },
  disabled: { opacity: opacities.disabled },
  pressed: { opacity: opacities.pressed },
});

function useModelChoice(target: ModelPickerTarget, models: ModelsRead) {
  const { connection } = useHost();
  const unavailable = useHostUnavailable();
  const [start, setStart] = useStartChoice();
  const [state, dispatch] = useReducer(pickReducer, {});
  const chat = target.kind === "chat" ? target.chat : undefined;
  const feed = useTurnsFeed(connection, chat, 0, { brief: true });
  const watched = feed.status === "ready" ? feed.data.chat : undefined;
  const header = chat === undefined ? (start ?? {}) : watched;
  const defaults = models.kind === "ready" ? models.defaults : undefined;
  const live = header && chatModelChoice(defaults, header);
  const choice = shownChoice(state, live);

  if (state.pick !== undefined && state.pick.choice !== choice) dispatch({ kind: "landed" });

  const choose = (next: ModelChoice) => {
    if (chat === undefined) {
      setStart(next);

      return;
    }

    dispatch({ kind: "pick", choice: next, live });
    connection.call("chats.update", { chat, ...next }).then(
      () => {
        dispatch({ kind: "saved", choice: next });
        void connection.call("models.set_default", next).catch(() => undefined);
      },
      (cause: unknown) => dispatch({ kind: "failed", choice: next, message: describeError(cause) }),
    );
  };

  return {
    choice,
    away: chat === undefined ? undefined : unavailable,
    failure: state.failure,
    choose,
  };
}
