import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { router } from "expo-router";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  withTiming,
} from "react-native-reanimated";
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
import { useModelCatalog } from "./remote-models.ts";
import { supportedThinkingLevel, THINKING_LABELS, thinkingLevelsFor } from "./thinking.ts";
import type { ThinkingLevel } from "./thinking.ts";

/** Whose model the picker sets: the default for new agents, or one head of a chat. */
export type ModelPickerTarget =
  | { readonly kind: "defaults" }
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

const SEARCH_FROM = 8;

const PAGE_SLIDE = { duration: 320, easing: Easing.out(Easing.cubic) } as const;

const HEADER_BUTTON = 36;

/**
 * The model sheet, in two pages that slide within it. Models lists the host's models; the chosen
 * one sits in a pill with its thinking level, and tapping that pill slides to Effort, where a
 * segmented track sets how hard the model thinks. Every choice applies at once, so the sheet
 * stays up until it is closed or swiped away.
 */
export function ModelPickerScreen({ target }: { target: ModelPickerTarget }) {
  const reduced = useReducedMotion();
  const { catalog, refresh } = useModelCatalog();
  const current = useCurrentChoice(target);
  const choose = useChooseModel(target);
  const [page, setPage] = useState<Page>("models");
  const [width, setWidth] = useState(0);
  const models = catalog.kind === "ready" ? catalog.models : [];

  const selected =
    choose.picked ??
    current.model ??
    (catalog.kind === "ready" ? catalog.defaultModel?.ref : undefined);

  const model = models.find((candidate) => sameModel(candidate.ref, selected));
  const levels = thinkingLevelsFor(model);
  const thinking = supportedThinkingLevel(model, choose.thinking ?? current.thinking);

  const pages = useAnimatedStyle(() => {
    const x = page === "effort" ? -width : 0;

    return { transform: [{ translateX: reduced ? x : withTiming(x, PAGE_SLIDE) }] };
  });

  const notice =
    choose.refusal ?? (choose.state.kind === "failed" ? choose.state.message : undefined);

  return (
    <View
      style={sheet.window}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      onAccessibilityEscape={page === "effort" ? () => setPage("models") : () => router.back()}
    >
      <Animated.View style={[sheet.pages, { width: width * 2 }, pages]}>
        <View
          style={[sheet.page, { width }]}
          accessibilityElementsHidden={page !== "models"}
          importantForAccessibility={page === "models" ? "auto" : "no-hide-descendants"}
        >
          <SheetHeader title="Model" leading="close" onLeading={() => router.back()} />
          {notice === undefined ? null : <Notice text={notice} />}
          <ModelsPage
            catalog={catalog}
            models={models}
            selected={selected}
            thinking={levels.length > 1 ? thinking : undefined}
            levels={levels}
            saving={choose.state.kind === "saving" ? choose.state.model : undefined}
            inactive={choose.state.kind === "saving" || choose.refusal !== undefined}
            onRetry={() => void refresh()}
            onPick={(next) => choose.pickModel(next, selected)}
            onOpenEffort={() => setPage("effort")}
          />
        </View>
        <View
          style={[sheet.page, { width }]}
          accessibilityElementsHidden={page !== "effort"}
          importantForAccessibility={page === "effort" ? "auto" : "no-hide-descendants"}
        >
          <SheetHeader title="Effort" leading="back" onLeading={() => setPage("models")} />
          {model === undefined || levels.length < 2 ? null : (
            <EffortPage
              key={JSON.stringify(model.ref)}
              levels={levels}
              level={thinking}
              recommended={model.defaultThinking}
              disabled={choose.refusal !== undefined}
              onChange={(level) => choose.pickThinking(model, level)}
            />
          )}
        </View>
      </Animated.View>
    </View>
  );
}

function SheetHeader({
  title,
  leading,
  onLeading,
}: {
  title: string;
  leading: "close" | "back";
  onLeading: () => void;
}) {
  return (
    <html.div style={styles.header}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={leading === "close" ? "Close" : "Back to models"}
        onPress={onLeading}
        style={sheet.headerSlot}
      >
        {({ pressed }) => (
          <html.div style={[styles.circle, pressed && styles.pressed]}>
            <Glyph name={leading === "close" ? "xmark" : "arrow.left"} size="status" tone="label" />
          </html.div>
        )}
      </Pressable>
      <html.h2 style={[textStyles.title, styles.headerTitle]}>{title}</html.h2>
      <html.div style={styles.headerEnd} />
    </html.div>
  );
}

function Notice({ text }: { text: string }) {
  return (
    <html.p role="alert" style={[textStyles.meta, textTones.errorInk, styles.notice]}>
      {text}
    </html.p>
  );
}

function ModelsPage({
  catalog,
  models,
  selected,
  thinking,
  levels,
  saving,
  inactive,
  onRetry,
  onPick,
  onOpenEffort,
}: {
  catalog: ReturnType<typeof useModelCatalog>["catalog"];
  models: readonly ModelInfo[];
  selected: ModelRef | undefined;
  thinking: ThinkingLevel | undefined;
  levels: readonly ThinkingLevel[];
  saving: ModelRef | undefined;
  inactive: boolean;
  onRetry: () => void;
  onPick: (model: ModelInfo) => void;
  onOpenEffort: () => void;
}) {
  const theme = useTheme();
  const [search, setSearch] = useState("");
  const needle = search.trim().toLocaleLowerCase();

  const matches = models.filter((model) =>
    `${model.name} ${model.ref.provider} ${model.ref.id}`.toLocaleLowerCase().includes(needle),
  );

  const chosen = models.find((model) => sameModel(model.ref, selected));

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
    <ScrollView
      style={sheet.fill}
      contentContainerStyle={sheet.list}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      {models.length < SEARCH_FROM ? null : (
        <html.div style={styles.search}>
          <SearchField
            value={search}
            onChangeText={setSearch}
            placeholder="Search models or providers"
            autoFocus={false}
          />
        </html.div>
      )}
      {matches.map((model) =>
        sameModel(model.ref, selected) ? (
          <ChosenModelRow
            key={JSON.stringify(model.ref)}
            model={model}
            thinking={thinking}
            levels={levels}
            onOpenEffort={onOpenEffort}
          />
        ) : (
          <ModelRow
            key={JSON.stringify(model.ref)}
            model={model}
            saving={sameModel(model.ref, saving)}
            inactive={inactive}
            onPress={() => onPick(model)}
          />
        ),
      )}
      {matches.length === 0 ? (
        <html.p style={[textStyles.meta, styles.caption]}>No models match that.</html.p>
      ) : null}
      {chosen === undefined || needle !== "" ? null : (
        <html.p style={[textStyles.meta, styles.caption]}>
          {`${chosen.ref.provider} \u00B7 ${chosen.ref.id}`}
        </html.p>
      )}
    </ScrollView>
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
      <html.span style={[textStyles.body, styles.name]}>{model.name}</html.span>
      {thinking === undefined ? null : (
        <>
          <EffortDots count={levels.length} index={levels.indexOf(thinking)} />
          <html.span style={[textStyles.content, textTones.secondaryLabel]}>{level}</html.span>
          <Glyph name="chevron.right" size="chevron" tone="secondaryLabel" />
        </>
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
          <html.span style={[textStyles.body, textTones.secondaryLabel, styles.name]}>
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
  recommended,
  disabled,
  onChange,
}: {
  levels: readonly ThinkingLevel[];
  level: ThinkingLevel;
  recommended: ThinkingLevel;
  disabled: boolean;
  onChange: (level: ThinkingLevel) => void;
}) {
  const [preview, setPreview] = useState<ThinkingLevel>();
  const shown = preview ?? level;

  return (
    <html.div style={[styles.effort, disabled && styles.disabled]}>
      <html.div style={styles.effortHead}>
        <html.span style={[textStyles.meta, shown !== recommended && styles.hidden]}>
          Recommended
        </html.span>
        <html.span style={textStyles.sheetTitle}>{THINKING_LABELS[shown]}</html.span>
      </html.div>
      <EffortSlider
        count={levels.length}
        index={levels.indexOf(shown)}
        label={THINKING_LABELS[shown]}
        onPreview={(index) => setPreview(levels[index])}
        onChange={(index) => {
          setPreview(undefined);
          const next = levels[index];

          if (next !== undefined && !disabled && next !== level) onChange(next);
        }}
      />
      <html.p style={[textStyles.meta, styles.explain]}>
        Higher effort thinks longer before it answers: more thorough work, but slower replies that
        use more of your limits.
      </html.p>
    </html.div>
  );
}

const sheet = StyleSheet.create({
  window: { flex: 1, overflow: "hidden" },
  pages: { flex: 1, flexDirection: "row" },
  page: { flex: 1 },
  fill: { flex: 1 },
  list: { paddingHorizontal: space.gutter, paddingBottom: space.section, gap: space.tight },
  headerSlot: {
    width: sizes.target,
    height: sizes.target,
    alignItems: "center",
    justifyContent: "center",
  },
});

const styles = css.create({
  header: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    paddingInline: space.slot,
    paddingTop: space.slot,
    paddingBottom: space.control,
  },
  circle: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: HEADER_BUTTON,
    height: HEADER_BUTTON,
    borderRadius: radii.capsule,
    backgroundColor: tokens.buttonFill,
  },
  headerTitle: { flexGrow: 1, margin: 0, textAlign: "center" },
  headerEnd: { width: sizes.target },
  notice: { margin: 0, paddingInline: space.sheet, paddingBottom: space.control },
  loading: {
    display: "flex",
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: space.glyphLabel,
    paddingTop: space.section,
  },
  search: { display: "flex", paddingBottom: space.control },
  row: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    minHeight: sizes.target + space.tight,
    paddingInline: space.gutter,
    borderRadius: radii.capsule,
    borderCurve: "continuous",
  },
  chosen: { backgroundColor: tokens.buttonFill },
  name: { flexGrow: 1, flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
  caption: { margin: 0, paddingInline: space.gutter, paddingTop: space.slot, textAlign: "start" },
  effort: {
    display: "flex",
    flexDirection: "column",
    gap: space.sheet,
    paddingInline: space.gutter,
    paddingTop: space.turn,
  },
  effortHead: { display: "flex", flexDirection: "column", alignItems: "center", gap: space.tight },
  explain: { margin: 0, paddingInline: space.tight, paddingTop: space.section, textAlign: "start" },
  hidden: { opacity: 0 },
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

function sameModel(model: ModelRef, other: ModelRef | undefined): boolean {
  return model.provider === other?.provider && model.id === other.id;
}
