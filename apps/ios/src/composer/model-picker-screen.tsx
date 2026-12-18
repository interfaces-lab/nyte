import { useEffect, useEffectEvent, useRef, useState } from "react";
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
import { skipToken, useQuery } from "@tanstack/react-query";
import type { IdChat, ModelsProvider, StoreThinking as ThinkingLevel } from "@nyte-ai/sdk/server";
import {
  chatModelChoice,
  modelRefFor,
  pickerGroups,
  supportedThinkingLevel,
  THINKING_LABELS,
  thinkingLevelsFor,
} from "@nyte-ai/sdk/view";
import type { ModelMode, ModelOption, SessionModel } from "@nyte-ai/sdk/view";
import { describeError } from "../computers/connection.ts";
import { useHost, useHostUnavailable } from "../computers/host-context.tsx";
import { providerTitle } from "../settings/model-listing.ts";
import { Glyph } from "../ui/glyph.tsx";
import { haptic } from "../ui/haptics.ts";
import { Inset, useScreenInsets } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { SearchField } from "../ui/search-field.tsx";
import {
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
import { chosenModel, useModels } from "./remote-models.ts";
import type { ModelsRead } from "./remote-models.ts";
import { Text } from "@nyte-ai/ui/text";

/**
 * Whose model the picker sets: the server's default for new chats, the chat New Agent starts next,
 * or one chat's.
 */
export type ModelPickerTarget =
  | { readonly kind: "defaults"; readonly effort?: boolean }
  | { readonly kind: "start" }
  | { readonly kind: "chat"; readonly chat: IdChat };

type Choosing =
  | { readonly kind: "idle" }
  | { readonly kind: "saving"; readonly model: string }
  | { readonly kind: "failed"; readonly message: string };

const PAGE_SLIDE = { duration: 320, easing: Easing.out(Easing.cubic) } as const;

const WHEEL_FADE = {
  distance: [0, 0.4, 0.9],
  opacity: [1, 1, 0.2],
  scale: [1, 1, 0.82],
} as const;

/**
 * The model sheet, in two pages that slide within it. Models lists the server's models in one run,
 * the chosen one held in the middle on a highlight and the rest shrinking and fading toward the
 * list's edges like a wheel's. Scrolling doesn't choose; a tap does, since every choice applies at
 * once. The chosen row carries its effort in a chip, and tapping it slides to Effort, where a
 * track sets how hard the model thinks. The sheet stays up until it is closed or swiped away, and
 * the rows keep their places while it is up.
 */
export function ModelPickerScreen({ target }: { target: ModelPickerTarget }) {
  const reduced = useReducedMotion();
  const insets = useScreenInsets();
  const models = useModels();
  const current = useCurrent(target, models);
  const choose = useChooseModel(target, current);
  const [fromWheel, setFromWheel] = useState(false);
  const direct = target.kind === "defaults" && target.effort;
  const model = choose.picked ?? current.option;
  const levels = thinkingLevelsFor(model);
  const effort = (direct || fromWheel) && levels.length > 1;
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
  const thinking = supportedThinkingLevel(model, choose.thinking ?? current.thinking);

  const pages = useAnimatedStyle(() => {
    const direction = I18nManager.isRTL ? 1 : -1;

    return { transform: [{ translateX: direction * pageProgress.get() * width }] };
  });

  const notice =
    choose.refusal ?? (choose.state.kind === "failed" ? choose.state.message : undefined);

  return (
    <View
      style={[sheet.window, { paddingTop: insets.top }]}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      onAccessibilityEscape={back}
    >
      <Stack.Screen options={{ title: effort ? "Effort" : "Model" }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button
          icon={fromWheel ? "arrow.left" : "xmark"}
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
            thinking={levels.length > 1 ? thinking : undefined}
            levels={levels}
            saving={choose.state.kind === "saving" ? choose.state.model : undefined}
            inactive={choose.state.kind === "saving" || choose.refusal !== undefined}
            bottomInset={insets.bottom}
            onPick={(next) => {
              haptic("selection");
              setPinnedOnPick(pinned);
              choose.pickModel(next, model);
            }}
            onOpenEffort={() => {
              haptic("selection");
              setFromWheel(true);
            }}
          />
        </View>
        <View
          style={[sheet.page, { width, paddingBottom: insets.bottom }]}
          accessibilityElementsHidden={!effort}
          importantForAccessibility={effort ? "auto" : "no-hide-descendants"}
        >
          {model === undefined || levels.length < 2 ? null : (
            <EffortPage
              key={model.key}
              levels={levels}
              level={thinking}
              disabled={choose.refusal !== undefined}
              onChange={(level) => choose.pickThinking(model, level)}
            />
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
  saving,
  inactive,
  bottomInset,
  onPick,
  onOpenEffort,
}: {
  models: ModelsRead;
  pinned: ModelOption | undefined;
  selected: ModelOption | undefined;
  thinking: ThinkingLevel | undefined;
  levels: readonly ThinkingLevel[];
  saving: string | undefined;
  inactive: boolean;
  bottomInset: number;
  onPick: (model: ModelOption) => void;
  onOpenEffort: () => void;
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
                onOpenEffort={onOpenEffort}
              />
            ) : (
              <ModelRow
                model={model}
                provider={providerLabel(catalog.providers, model)}
                saving={model.key === saving}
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
    <Animated.ScrollView
      ref={scroller}
      style={sheet.fill}
      onScroll={onScroll}
      scrollEventThrottle={16}
      contentInsetAdjustmentBehavior="never"
      scrollIndicatorInsets={{ bottom: bottomInset }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      onLayout={(event) => {
        const next = event.nativeEvent.layout.height;

        viewport.set(next);
        setHeight(next);
      }}
    >
      <Inset>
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
          <View style={{ height: rest + bottomInset }} />
        </html.div>
      </Inset>
    </Animated.ScrollView>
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
  onOpenEffort,
}: {
  model: ModelOption;
  thinking: ThinkingLevel | undefined;
  levels: readonly ThinkingLevel[];
  onOpenEffort: () => void;
}) {
  const level = thinking === undefined ? undefined : THINKING_LABELS[thinking];
  const body = (
    <>
      <html.span style={[textStyles.title, styles.name]}>{model.name}</html.span>
      {thinking === undefined ? null : (
        <html.div style={styles.chip}>
          <EffortDots count={levels.length} index={levels.indexOf(thinking)} />
          <html.span style={textStyles.chipLabel}>{level}</html.span>
          <Glyph name="chevron.right" size="chevron" tone="tertiaryLabel" />
        </html.div>
      )}
    </>
  );

  if (thinking === undefined) {
    return (
      <html.div aria-label={`${model.name}, chosen`} style={[styles.row, styles.chosen]}>
        {body}
      </html.div>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${model.name}, chosen, effort ${level ?? ""}`}
      accessibilityHint="Sets how hard it thinks"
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
  saving,
  inactive,
  onPress,
}: {
  model: ModelOption;
  provider: string;
  saving: boolean;
  inactive: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${model.name}, ${provider}`}
      accessibilityState={{ disabled: inactive, busy: saving }}
      disabled={inactive}
      onPress={onPress}
    >
      {({ pressed }) => (
        <html.div style={[styles.row, pressed && styles.pressed]}>
          <html.span style={[textStyles.rowLabel, textTones.secondaryLabel, styles.name]}>
            {model.name}
          </html.span>
          {saving ? <Loader size={iconSizes.status} color={theme.secondaryLabel} /> : null}
        </html.div>
      )}
    </Pressable>
  );
}

function EffortPage({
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
    <html.div style={[styles.effort, disabled && styles.disabled]}>
      <Inset>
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
      </Inset>
    </html.div>
  );
}

const sheet = StyleSheet.create({
  window: { flex: 1, overflow: "hidden" },
  pages: { flex: 1, flexDirection: "row" },
  page: { flex: 1 },
  fill: { flex: 1 },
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
  wheel: { display: "flex", flexDirection: "column", gap: space.glyphLabel },
  row: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    minHeight: sizes.wheelRow,
    paddingInline: space.sheet,
    borderRadius: radii.capsule,
    borderCurve: "continuous",
  },
  chosen: {
    minHeight: sizes.wheelChoice,
    paddingInlineEnd: space.control,
    backgroundColor: tokens.buttonFill,
  },
  name: { flexGrow: 1, flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
  chip: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
    gap: space.control,
    minHeight: sizes.effortChip,
    paddingInlineStart: space.slot,
    paddingInlineEnd: space.control,
    borderRadius: radii.capsule,
    borderCurve: "continuous",
    backgroundColor: tokens.chipOnFill,
    boxShadow: tokens.cardShadow,
  },
  caption: { margin: 0, paddingTop: space.slot, textAlign: "center" },
  effort: {
    display: "flex",
    flexDirection: "column",
    boxSizing: "border-box",
    height: "100%",
    justifyContent: "center",
    paddingBottom: space.section,
  },
  effortStage: { display: "flex", flexDirection: "column", gap: space.turn },
  effortValue: { textAlign: "center" },
  disabled: { opacity: opacities.disabled },
  pressed: { opacity: opacities.pressed },
});

function useCurrent(target: ModelPickerTarget, models: ModelsRead) {
  const { connection, host } = useHost();
  const chat = target.kind === "chat" ? target.chat : undefined;
  const read = useQuery({
    queryKey: ["chat-model", host.id, chat],
    queryFn: chat === undefined ? skipToken : () => connection.call("chats.read", { chat }),
  });
  const [start] = useStartChoice();
  const header =
    target.kind === "defaults" ? {} : target.kind === "start" ? (start ?? {}) : read.data?.chat;
  const defaults = models.kind === "ready" ? models.defaults : undefined;

  return chosenModel(models, header && chatModelChoice(defaults, header));
}

function useChooseModel(target: ModelPickerTarget, current: SessionModel) {
  const { connection } = useHost();
  const [state, setState] = useState<Choosing>({ kind: "idle" });
  const [picked, setPicked] = useState<ModelOption>();
  const [thinking, setThinking] = useState<ThinkingLevel>();
  const unavailable = useHostUnavailable();
  const away = target.kind === "start" ? undefined : unavailable;
  const [, setStart] = useStartChoice();

  const apply = (
    option: ModelOption,
    choice: { readonly thinking: ThinkingLevel; readonly modes: readonly ModelMode[] },
    undo: () => void,
  ) => {
    const model = modelRefFor(option, choice.modes);

    if (target.kind === "start") {
      setStart({ model, thinking: choice.thinking });

      return;
    }
    setState({ kind: "saving", model: option.key });
    const saved =
      target.kind === "chat"
        ? connection.call("chats.update", { chat: target.chat, model, thinking: choice.thinking })
        : connection.call("models.set_default", { model, thinking: choice.thinking });

    saved.then(
      () => setState({ kind: "idle" }),
      (cause: unknown) => {
        undo();
        setState({ kind: "failed", message: describeError(cause) });
      },
    );
  };

  const pickModel = (option: ModelOption, shown: ModelOption | undefined) => {
    if (option.key === shown?.key || state.kind === "saving" || away !== undefined) return;
    setPicked(option);
    setThinking(undefined);
    apply(option, { thinking: supportedThinkingLevel(option, undefined), modes: [] }, () => {
      setPicked(undefined);
    });
  };

  const pickThinking = (option: ModelOption, level: ThinkingLevel) => {
    if (state.kind === "saving" || away !== undefined) return;
    const before = thinking;
    const modes = picked === undefined ? current.modes : [];
    setThinking(level);
    apply(option, { thinking: level, modes }, () => setThinking(before));
  };

  return {
    state,
    picked,
    thinking,
    refusal: away === undefined ? undefined : `Can't change the model. ${away}`,
    pickModel,
    pickThinking,
  };
}
