import { useLayoutEffect, useRef, useState } from "react";
import { router } from "expo-router";
import { StyleSheet, TextInput, View, useColorScheme, useWindowDimensions } from "react-native";
import type { TextInputInstance } from "react-native";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import { css, html } from "react-strict-dom";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { controls, spacing, textStyles, useTheme } from "../ui/theme.ts";
import { useHost } from "../computers/host-context.tsx";
import { MAX_ATTACHMENTS } from "../media/attachments.ts";
import { ComposerAttachment } from "./composer-attachment.tsx";
import { AttachmentsMenu } from "./attachments-menu.tsx";
import { SuggestionMenu } from "./suggestion-menu.tsx";
import { acceptSuggestion, useCompletions } from "./completions.ts";
import type { Suggestion } from "./completions.ts";
import { PendingStartStrip, usePendingStart, useRegistryFolders } from "./workspace-start.tsx";
import { formatElapsed, useDictation, waveHeight } from "./dictation.ts";
import { GlassView } from "expo-glass-effect";
import { COMPOSER, STRIP } from "./composer-geometry.ts";
import type { CardGeometry } from "./composer-geometry.ts";
import { useChatDraft } from "./drafts.ts";
import type { ComposerTarget } from "./composer-target.ts";
import { ComposerControls } from "./composer-controls.tsx";
import { ComposerActions } from "./composer-actions.tsx";
import { useStartModel } from "./use-composer-model.ts";
import { useComposerAttachments } from "./use-composer-attachments.ts";
import { useComposerSubmit } from "./use-composer-submit.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { useDelivery } from "../settings/preferences.ts";
import { AttachButton } from "./attach-button.tsx";
import { Loader } from "../ui/loader.tsx";

const INPUT_LINE_HEIGHT = 24;

const INPUT_MAX_LINES = 6;

export function Composer({
  target,
  placeholder,
  gutters,
  workspaceEpoch = 0,
  onBusyChange,
}: {
  target: ComposerTarget;
  placeholder: string;
  gutters: { left: number; right: number };
  workspaceEpoch?: number;
  onBusyChange?: (busy: boolean) => void;
}) {
  const theme = useTheme();
  const dark = useColorScheme() === "dark";
  const { client } = useHost();
  const folders = useRegistryFolders();
  const pendingStart = usePendingStart();
  const [draft, setDraft] = useChatDraft(target.kind === "session" ? target.sessionId : undefined);
  const [caret, setCaret] = useState(draft.length);
  const [focused, setFocused] = useState(false);
  const [starting, setStarting] = useState(false);
  const [localError, setLocalError] = useState<string>();
  const delivery = useDelivery().value;
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight, fontScale } = useWindowDimensions();
  const inputLineHeight = INPUT_LINE_HEIGHT * fontScale;
  const fieldRef = useRef<TextInputInstance>(null);
  const selectionOnCommit = useRef<{ draft: string; caret: number } | undefined>(undefined);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- restores the TextInput caret before paint
  useLayoutEffect(() => {
    const selection = selectionOnCommit.current;
    selectionOnCommit.current = undefined;

    if (selection !== undefined && draft === selection.draft) {
      fieldRef.current?.setSelection(selection.caret, selection.caret);
    }
  }, [draft]);
  const keyboard = useReanimatedKeyboardAnimation();
  const attachmentsHeight = useSharedValue(0);
  const bodyHeight = useSharedValue(0);
  const topControlsHeight = useSharedValue(0);

  const { completion, commands } = useCompletions(
    client,
    target.kind === "session"
      ? { kind: "session", workspace: target.workspace, catalog: target.catalog }
      : { kind: "registered", id: folders.kind === "ready" ? folders.selected?.id : undefined },
    draft,
    caret,
    focused,
    workspaceEpoch,
  );

  const dictationBase = useRef("");

  const dictation = useDictation((transcript) => {
    const base = dictationBase.current;
    setDraft(base === "" || transcript === "" ? base + transcript : `${base} ${transcript}`);
  });

  const start = useStartModel(client, target.kind === "new");
  const sending = target.kind === "session" ? target.sending : starting;
  const running = target.kind === "session" && target.running;

  const cardDock = useDerivedValue(
    () =>
      -keyboard.height.get() +
      insets.bottom +
      (spacing.sm - insets.bottom) * keyboard.progress.get() +
      spacing.xs,
  );

  const cardHeight = useDerivedValue(() => attachmentsHeight.get() + bodyHeight.get());

  const card: CardGeometry = {
    left: gutters.left,
    width: windowWidth - gutters.left - gutters.right,
    windowHeight,
    dock: cardDock,
    strip: attachmentsHeight,
    body: bodyHeight,
  };

  const attachments = useComposerAttachments({
    blocked: sending,
    card,
    reportError: setLocalError,
    onStaging: target.kind === "new" ? onBusyChange : undefined,
  });

  const { images, access, covered, progress } = attachments;
  const recentPhotos = access === undefined || access.kind === "denied" ? [] : access.photos;
  const busy = sending || attachments.staging;
  const hasContent = draft.trim() !== "" || images.length > 0;

  const { notice, submit, editStart } = useComposerSubmit({
    client,
    target,
    folders,
    draft,
    setDraft,
    attachments,
    commands,
    delivery,
    start,
    setStarting,
    onBusyChange,
    reportError: setLocalError,
  });

  const error =
    localError ?? dictation.error ?? (target.kind === "session" ? target.error : undefined);

  const menuObstructionHeight = useDerivedValue(
    () => cardHeight.get() + topControlsHeight.get() + spacing.xs,
  );

  const accept = (suggestion: Suggestion) => {
    if (completion === undefined) return;
    const next = acceptSuggestion(draft, completion.trigger, suggestion);
    selectionOnCommit.current = next;
    setDraft(next.draft);
    setCaret(next.caret);
  };

  const keyboardInset = useAnimatedStyle(() => ({
    paddingBottom: insets.bottom + (spacing.sm - insets.bottom) * keyboard.progress.get(),
  }));

  const attachmentStripStyle = useAnimatedStyle(() => ({ height: attachmentsHeight.get() }));

  const cardContentStyle = useAnimatedStyle(() => ({
    opacity: covered ? interpolate(progress.get(), [0, 0.35], [1, 0], Extrapolation.CLAMP) : 1,
  }));

  return (
    <Animated.View style={keyboardInset}>
      <html.div style={[styles.composer, styles.insets(gutters.left, gutters.right)]}>
        {attachments.staging && !attachments.reserved ? (
          <html.div style={styles.attachmentStatus} aria-live="polite">
            <Loader size={20} color={theme.muted} />
            <html.span style={textStyles.caption}>Preparing photo…</html.span>
          </html.div>
        ) : attachments.remaining <= 0 ? (
          <html.p style={textStyles.caption}>
            {`Up to ${String(MAX_ATTACHMENTS)} photos per message.`}
          </html.p>
        ) : null}
        {target.kind === "new" && pendingStart !== undefined ? (
          <PendingStartStrip
            key={pendingStart.input.requestId}
            pending={pendingStart}
            onEdit={editStart}
          />
        ) : null}
        {error ? (
          <html.p role="alert" style={textStyles.error}>
            {error}
          </html.p>
        ) : notice === undefined ? null : (
          <html.p role="status" style={textStyles.caption}>
            {notice}
          </html.p>
        )}
        {completion === undefined ? null : (
          <>
            <SuggestionMenu
              completion={completion}
              onAccept={accept}
              cardHeight={menuObstructionHeight}
              cardDock={cardDock}
            />
            <ClosesOnMount close={attachments.close} />
          </>
        )}
        <ComposerControls
          target={target}
          expanded={focused || dictation.recording}
          onHeight={(height) => topControlsHeight.set(height)}
        />
        <GlassView isInteractive glassEffectStyle={covered ? "none" : "regular"} style={field.card}>
          <Animated.View style={cardContentStyle}>
            <Animated.View style={[{ overflow: "hidden" }, attachmentStripStyle]}>
              <View
                onLayout={(event) =>
                  attachmentsHeight.set(withTiming(event.nativeEvent.layout.height, STRIP.timing))
                }
                style={images.length === 0 && !attachments.reserved ? undefined : field.attachments}
              >
                {images.map((image, index) => (
                  <ComposerAttachment
                    key={image.id}
                    image={image}
                    index={index}
                    hidden={attachments.landing.hiddenId === image.id}
                    disabled={sending}
                    onAnnotate={() =>
                      router.push(
                        `/annotate?imageId=${encodeURIComponent(image.id)}&uri=${encodeURIComponent(image.uri)}`,
                      )
                    }
                    onRemove={() => attachments.remove(image.id)}
                  />
                ))}
                {attachments.reserved ? <View style={field.slot} /> : null}
              </View>
            </Animated.View>
            <View onLayout={(event) => bodyHeight.set(event.nativeEvent.layout.height)}>
              {dictation.recording ? (
                <html.div style={styles.recording} role="status">
                  <html.span style={[textStyles.caption, styles.recorderTime]}>
                    {formatElapsed(dictation.elapsed)}
                  </html.span>
                  <View style={field.waveform} pointerEvents="none">
                    {dictation.levels.map((sample, index) => (
                      <View
                        key={index}
                        style={[
                          field.waveBar,
                          { height: waveHeight(sample), backgroundColor: theme.accent },
                        ]}
                      />
                    ))}
                  </View>
                </html.div>
              ) : null}
              <View style={field.inputArea}>
                <TextInput
                  ref={fieldRef}
                  style={[
                    field.input,
                    {
                      minHeight: inputLineHeight,
                      maxHeight: inputLineHeight * INPUT_MAX_LINES,
                      color: dictation.recording ? theme.accent : theme.foreground,
                    },
                  ]}
                  value={draft}
                  onChangeText={(text) => {
                    setCaret((current) =>
                      current >= draft.length ? text.length : Math.min(current, text.length),
                    );
                    setDraft(text);
                  }}
                  onSelectionChange={(event) => {
                    setCaret(event.nativeEvent.selection.end);
                  }}
                  onFocus={() => setFocused(true)}
                  onBlur={() => setFocused(false)}
                  placeholder={placeholder}
                  placeholderTextColor={theme.muted}
                  selectionColor={theme.accent}
                  editable={(target.kind === "session" || !sending) && !dictation.recording}
                  multiline
                  submitBehavior="newline"
                  returnKeyType="default"
                  keyboardAppearance={dark ? "dark" : "light"}
                  accessibilityLabel={placeholder}
                />
              </View>
              <ComposerActions
                attach={
                  <AttachButton
                    photos={recentPhotos}
                    holdable={!attachments.disabled && !attachments.shown}
                    disabled={attachments.disabled}
                    expanded={attachments.shown}
                    card={card}
                    slot={images.length}
                    landing={attachments.landing.active}
                    onPress={attachments.open}
                    onPick={attachments.pickRecent}
                    onDocked={attachments.landing.arrive}
                  />
                }
                recording={dictation.recording}
                onStopDictation={dictation.stop}
                onDictate={() => {
                  dictationBase.current = draft.trimEnd();
                  void dictation.start();
                }}
                hasContent={hasContent}
                sendLabel={
                  running && delivery === "queue"
                    ? "Queue message"
                    : running
                      ? "Steer response"
                      : "Send message"
                }
                sending={sending}
                busy={busy}
                onSend={() => {
                  if (!busy) submit();
                }}
              />
            </View>
          </Animated.View>
        </GlassView>
      </html.div>
      {attachments.shown ? (
        <AttachmentsMenu
          attachments={attachments}
          card={card}
          onCapture={(image) => {
            attachments.add([image]);
            attachments.close();
          }}
        />
      ) : null}
    </Animated.View>
  );
}

function ClosesOnMount(props: { close: () => void }) {
  useMountEffect(props.close);

  return null;
}

const field = StyleSheet.create({
  card: {
    borderCurve: "continuous",
    borderRadius: COMPOSER.height / 2,
    minWidth: 0,
  },
  attachments: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: STRIP.gap,
    paddingHorizontal: STRIP.inset,
    paddingTop: STRIP.inset,
    paddingBottom: STRIP.bottom,
  },
  slot: { width: STRIP.thumb, height: STRIP.thumb },
  inputArea: {
    minHeight: COMPOSER.height,
    justifyContent: "center",
    paddingVertical: spacing.md,
    paddingHorizontal: controls.touchTarget + spacing.sm,
  },
  input: {
    minWidth: 0,
    minHeight: INPUT_LINE_HEIGHT,
    fontSize: COMPOSER.fontSize,
    lineHeight: INPUT_LINE_HEIGHT,
    padding: 0,
    textAlignVertical: "top",
    alignSelf: "stretch",
  },
  waveform: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    height: 20,
    overflow: "hidden",
  },
  waveBar: { width: 3, borderRadius: 2 },
});

const styles = css.create({
  composer: {
    display: "flex",
    flexDirection: "column",
    gap: spacing.xs,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xs,
  },
  recording: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingInline: spacing.lg,
    paddingBottom: spacing.sm,
  },
  recorderTime: { fontVariantNumeric: "tabular-nums" },
  attachmentStatus: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  insets: (left: number, right: number) => ({
    paddingLeft: left,
    paddingRight: right,
  }),
});
