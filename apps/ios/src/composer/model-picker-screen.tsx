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
import type {
  ConfigurationPatch,
  ConfigureOutcome,
  HeadName,
  ModelInfo,
  ModelRef,
  SessionId,
} from "@nyte-ai/sdk";
import { describeHostError } from "../computers/connection.ts";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { hostUnavailableReason } from "../computers/host-status.ts";
import { useChat } from "../computers/live.ts";
import { useDefaultModel } from "../settings/agent-defaults.ts";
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
import { modelWheel, sameModel } from "./model-sections.ts";
import type { ProviderListing } from "./model-sections.ts";
import { useModelCatalog } from "./remote-models.ts";
import { supportedThinkingLevel, THINKING_LABELS, thinkingLevelsFor } from "./thinking.ts";
import type { ThinkingLevel } from "./thinking.ts";

/** Whose model the picker sets: the default for new agents, or one head of a chat. */
export type ModelPickerTarget =
  | { readonly kind: "defaults"; readonly fromSettings?: boolean }
  | { readonly kind: "chat"; readonly session: SessionId; readonly head: HeadName };

interface Choice {
  readonly model: ModelRef | undefined;
  readonly thinking: ThinkingLevel | undefined;
}

type Choosing =
  | { readonly kind: "idle" }
  | { readonly kind: "saving"; readonly model: ModelRef | undefined }
  | { readonly kind: "failed"; readonly message: string };

type Page = "models" | "effort";

const PAGE_SLIDE = { duration: 320, easing: Easing.out(Easing.cubic) } as const;

const WHEEL_FADE = {
  distance: [0, 0.4, 0.9],
  opacity: [1, 1, 0.2],
  scale: [1, 1, 0.82],
} as const;

function modelKey(ref: ModelRef): string {
  return `${ref.provider}:${ref.id}`;
}

/**
 * The model sheet, in two pages that slide within it. Models lists the host's models in one run,
 * the chosen one held in the middle on a highlight and the rest shrinking and fading toward the
 * list's edges like a wheel's. Scrolling doesn't choose; a tap does, since every choice applies at
 * once. The chosen row carries its effort in a chip, and tapping it slides to Effort, where a
 * track sets how hard the model thinks. The sheet stays up until it is closed or swiped away, and
 * the rows keep their places while it is up.
 */
export function ModelPickerScreen({ target }: { target: ModelPickerTarget }) {
  const reduced = useReducedMotion();
  const insets = useScreenInsets();
  const { catalog, refresh } = useModelCatalog();
  const current = useCurrentChoice(target);
  const choose = useChooseModel(target);
  const [page, setPage] = useState<Page>("models");
  const [width, setWidth] = useState(0);
  const [pinnedOnPick, setPinnedOnPick] = useState<ModelRef>();
  const pageProgress = useSharedValue(0);
  const models = catalog.kind === "ready" ? catalog.models : [];
  const providers = catalog.kind === "ready" ? catalog.providers : [];
  const effort = page === "effort";

  // oxlint-disable-next-line nyte-code/no-direct-effect -- drives page slide independently of container width so rotation/resizing snaps instead of sliding
  useEffect(() => {
    const goal = effort ? 1 : 0;
    pageProgress.set(reduced ? goal : withTiming(goal, PAGE_SLIDE));
  }, [effort, reduced, pageProgress]);

  const selected =
    choose.picked ??
    current.model ??
    (catalog.kind === "ready" ? catalog.defaultModel?.ref : undefined);

  const pinned = pinnedOnPick ?? selected;

  const model = models.find((candidate) => sameModel(candidate.ref, selected));
  const levels = target.kind === "defaults" && target.fromSettings ? [] : thinkingLevelsFor(model);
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
      onAccessibilityEscape={effort ? () => setPage("models") : () => router.back()}
    >
      <Stack.Screen options={{ title: effort ? "Effort" : "Model" }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button
          icon={effort ? "arrow.left" : "xmark"}
          accessibilityLabel={effort ? "Back to models" : "Close"}
          onPress={effort ? () => setPage("models") : () => router.back()}
        />
      </Stack.Toolbar>
      <Animated.View style={[sheet.pages, { width: width * 2 }, pages]}>
        <View
          style={[sheet.page, { width }]}
          accessibilityElementsHidden={effort}
          importantForAccessibility={effort ? "no-hide-descendants" : "auto"}
        >
          {notice === undefined ? null : <Notice text={notice} />}
          <ModelsPage
            catalog={catalog}
            models={models}
            providers={providers}
            pinned={pinned}
            selected={selected}
            thinking={levels.length > 1 ? thinking : undefined}
            levels={levels}
            saving={choose.state.kind === "saving" ? choose.state.model : undefined}
            inactive={choose.state.kind === "saving" || choose.refusal !== undefined}
            bottomInset={insets.bottom}
            onRetry={() => void refresh()}
            onPick={(next) => {
              haptic("selection");
              setPinnedOnPick(pinned);
              choose.pickModel(next, selected);
            }}
            onOpenEffort={() => {
              haptic("selection");
              setPage("effort");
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
              key={modelKey(model.ref)}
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
      <html.p role="alert" style={[textStyles.meta, textTones.errorInk, styles.notice]}>
        {text}
      </html.p>
    </Inset>
  );
}

function ModelsPage({
  catalog,
  models,
  providers,
  pinned,
  selected,
  thinking,
  levels,
  saving,
  inactive,
  bottomInset,
  onRetry,
  onPick,
  onOpenEffort,
}: {
  catalog: ReturnType<typeof useModelCatalog>["catalog"];
  models: readonly ModelInfo[];
  providers: readonly ProviderListing[];
  pinned: ModelRef | undefined;
  selected: ModelRef | undefined;
  thinking: ThinkingLevel | undefined;
  levels: readonly ThinkingLevel[];
  saving: ModelRef | undefined;
  inactive: boolean;
  bottomInset: number;
  onRetry: () => void;
  onPick: (model: ModelInfo) => void;
  onOpenEffort: () => void;
}) {
  const theme = useTheme();
  const [search, setSearch] = useState("");
  const wheel = modelWheel(models, providers, [pinned, selected], search);

  if (catalog.kind === "loading") {
    return (
      <html.div style={styles.loading} role="status">
        <Loader size={iconSizes.status} color={theme.secondaryLabel} />
        <html.span style={textStyles.meta}>Loading models…</html.span>
      </html.div>
    );
  }

  if (catalog.kind === "failed") {
    return (
      <Unavailable
        title="Couldn't load models"
        description={catalog.message}
        systemImage="exclamationmark.triangle"
        actions={[{ label: "Try Again", prominent: true, onPress: onRetry }]}
      />
    );
  }

  if (models.length === 0) {
    return (
      <Unavailable
        title="No models available"
        description="Enable a model on your Mac, then come back."
        systemImage="cpu"
      />
    );
  }

  return (
    <View style={sheet.fill}>
      <Inset>
        <html.div style={styles.search}>
          <SearchField
            value={search}
            onChangeText={setSearch}
            placeholder="Search models"
            autoFocus={false}
          />
        </html.div>
      </Inset>
      {wheel.length === 0 ? (
        <Inset>
          <html.p style={[textStyles.meta, styles.caption]}>
            {search.trim() === ""
              ? "Every model is hidden. Show some in Settings › Providers on your Mac."
              : "No models match that."}
          </html.p>
        </Inset>
      ) : (
        <ModelWheel
          models={wheel}
          chosen={selected}
          holdsChosen={search.trim() === ""}
          bottomInset={bottomInset}
          renderRow={(model) =>
            sameModel(model.ref, selected) ? (
              <ChosenModelRow
                model={model}
                thinking={thinking}
                levels={levels}
                onOpenEffort={onOpenEffort}
              />
            ) : (
              <ModelRow
                model={model}
                saving={sameModel(model.ref, saving)}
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

function ModelWheel({
  models,
  chosen,
  holdsChosen,
  bottomInset,
  renderRow,
}: {
  models: readonly ModelInfo[];
  chosen: ModelRef | undefined;
  holdsChosen: boolean;
  bottomInset: number;
  renderRow: (model: ModelInfo) => ReactNode;
}) {
  const reduced = useReducedMotion();
  const scroller = useAnimatedRef<Animated.ScrollView>();
  const scroll = useSharedValue(0);
  const viewport = useSharedValue(0);
  const [height, setHeight] = useState(0);
  const rows = useRef(new Map<string, LayoutRectangle>());
  const centred = useRef(false);
  const chosenKey = chosen === undefined ? undefined : modelKey(chosen);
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
            const key = modelKey(model.ref);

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
  const top = useSharedValue(0);
  const tall = useSharedValue(0);

  const fade = useAnimatedStyle(() => {
    const half = viewport.get() / 2;

    if (half === 0 || tall.get() === 0) return {};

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
  model: ModelInfo;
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
  saving,
  inactive,
  onPress,
}: {
  model: ModelInfo;
  saving: boolean;
  inactive: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${model.name}, ${model.ref.provider}`}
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
  caption: { margin: 0, paddingTop: space.section, textAlign: "center" },
  effort: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    justifyContent: "center",
    paddingBottom: space.section,
  },
  effortStage: { display: "flex", flexDirection: "column", gap: space.turn },
  effortValue: { textAlign: "center" },
  disabled: { opacity: opacities.disabled },
  pressed: { opacity: opacities.pressed },
});

function useCurrentChoice(target: ModelPickerTarget): Choice {
  const client = useHost().client;
  const defaults = useDefaultModel();
  const chat = useChat(
    client,
    target.kind === "chat" ? target.session : undefined,
    target.kind === "chat" ? target.head : undefined,
  );

  if (target.kind === "defaults") {
    const model = defaults.model;

    return {
      model: model?.ref,
      thinking:
        model === undefined ? undefined : supportedThinkingLevel(model, defaults.defaults.thinking),
    };
  }

  const configuration = chat?.view.configuration;
  const chosen = configuration?.selected ?? configuration?.effective;

  return { model: chosen?.model, thinking: chosen?.thinking };
}

function useChooseModel(target: ModelPickerTarget) {
  const { client, host, newerHost } = useHost();
  const status = useHostStatus().status;
  const defaults = useDefaultModel().defaults;
  const [state, setState] = useState<Choosing>({ kind: "idle" });
  const [picked, setPicked] = useState<ModelRef>();
  const [thinking, setThinking] = useState<ThinkingLevel>();
  const away = target.kind === "chat" ? hostUnavailableReason(status, host.name) : undefined;

  const configure = (patch: ConfigurationPatch, undo: () => void) => {
    if (target.kind !== "chat") return;
    setState({ kind: "saving", model: patch.model });

    void client
      .session(target.session)
      .head(target.head)
      .configure(patch)
      .then(configureFailure, (cause: unknown) => describeHostError(cause, newerHost))
      .then((failure) => {
        if (failure === undefined) {
          setState({ kind: "idle" });

          return;
        }

        undo();
        setState({ kind: "failed", message: failure });
      });
  };

  const pickModel = (model: ModelInfo, current: ModelRef | undefined) => {
    if (sameModel(model.ref, current) || state.kind === "saving" || away !== undefined) return;
    setPicked(model.ref);
    setThinking(undefined);

    if (target.kind === "defaults") {
      defaults.chooseModel(model);

      return;
    }

    configure({ model: model.ref }, () => setPicked(undefined));
  };

  const pickThinking = (model: ModelInfo | undefined, level: ThinkingLevel) => {
    if (state.kind === "saving" || away !== undefined) return;
    setThinking(level);

    if (target.kind === "defaults") {
      defaults.chooseThinking(model, level);

      return;
    }

    configure({ thinking: level }, () => setThinking(undefined));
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

function configureFailure(outcome: ConfigureOutcome): string | undefined {
  switch (outcome.kind) {
    case "configured":
      return undefined;
    case "unknown-model":
      return "That model is no longer available on your Mac. Refresh the model list.";
    default:
      return "Your Mac couldn't apply that model choice.";
  }
}
