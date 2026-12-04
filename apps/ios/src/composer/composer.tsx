import { useLayoutEffect, useRef, useState } from "react";
import { router, useIsFocused } from "expo-router";
import { StyleSheet, TextInput, View, useColorScheme, useWindowDimensions } from "react-native";
import type { TextInputInstance } from "react-native";
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import { css, html } from "react-strict-dom";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  useTheme,
  space,
  sizes,
  iconSizes,
  typeScale,
  textStyles,
  textTones,
} from "../ui/theme.ts";
import { GlassSurface } from "../ui/glass.tsx";
import { Bar, Inset } from "../ui/layout.tsx";
import { useHost } from "../computers/host-context.tsx";
import { MAX_ATTACHMENTS } from "../media/attachments.ts";
import { ComposerAttachment } from "./composer-attachment.tsx";
import { AttachmentsMenu } from "./attachments-menu.tsx";
import { SuggestionMenu } from "./suggestion-menu.tsx";
import { acceptSuggestion, useCompletions } from "./completions.ts";
import type { Suggestion } from "./completions.ts";
import { useRegistryFolders, useWaitingStarts, WaitingStartStrip } from "./workspace-start.tsx";
import { formatElapsed, useDictation, waveHeight } from "./dictation.ts";
import { COMPOSER, FIELD, STRIP, fieldFrame } from "./composer-geometry.ts";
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
import { haptic } from "../ui/haptics.ts";
import { useKeyCommand } from "../ui/key-commands.ts";

const WAVE = { bar: 2, gap: 2 } as const;

/** A separate + circle beside one glass field, laid out on the screen's gutter. */
export function Composer({
  target,
  placeholder,
  workspaceEpoch = 0,
  onBusyChange,
}: {
  target: ComposerTarget;
  placeholder: string;
  workspaceEpoch?: number;
  onBusyChange?: (busy: boolean) => void;
}) {
  const theme = useTheme();
  const dark = useColorScheme() === "dark";
  const { client } = useHost();
  const folders = useRegistryFolders();
  const waitingStarts = useWaitingStarts();
  const [draft, setDraft] = useChatDraft(target.kind === "session" ? target.sessionId : undefined);
  const [caret, setCaret] = useState(draft.length);
  const [focused, setFocused] = useState(false);
  const [starting, setStarting] = useState(false);
  const [localError, setLocalError] = useState<string>();
  const delivery = useDelivery().value;
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight, fontScale } = useWindowDimensions();
  const inputLineHeight = typeScale.body.lineHeight * fontScale;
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
  const notesHeight = useSharedValue(0);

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
  const session = target.kind === "session" ? target : undefined;
  const sending = session === undefined ? starting : session.sending;
  const running = session?.running === true;

  const cardDock = useDerivedValue(
    () => -keyboard.height.get() + insets.bottom * (1 - keyboard.progress.get()) + space.control,
  );

  const cardHeight = useDerivedValue(() => attachmentsHeight.get() + bodyHeight.get());

  const card: CardGeometry = {
    ...fieldFrame(windowWidth),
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

  const { images, access } = attachments;
  const recentPhotos = access === undefined || access.kind === "denied" ? [] : access.photos;
  const busy = sending || attachments.staging;
  const hasContent = draft.trim() !== "" || images.length > 0;
  const canSend =
    target.kind === "session" || folders.kind !== "ready" || folders.selected !== undefined;

  const { notice, submit } = useComposerSubmit({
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

  const error = localError ?? dictation.error ?? session?.error;
  const preparing = attachments.staging && !attachments.reserved;
  const atLimit = !preparing && attachments.remaining <= 0;
  const pending = target.kind === "new" && waitingStarts.length > 0 ? waitingStarts : undefined;
  const switchesHead = (focused || dictation.recording) && (session?.heads.length ?? 0) > 1;
  const hinted = running && hasContent;

  const noted =
    switchesHead ||
    hinted ||
    preparing ||
    atLimit ||
    pending !== undefined ||
    error !== undefined ||
    notice !== undefined;

  const menuObstructionHeight = useDerivedValue(
    () => cardHeight.get() + notesHeight.get() + space.control,
  );

  const accept = (suggestion: Suggestion) => {
    if (completion === undefined) return;
    const next = acceptSuggestion(draft, completion.trigger, suggestion);
    selectionOnCommit.current = next;
    setDraft(next.draft);
    setCaret(next.caret);
  };

  const stop = () => {
    haptic("rigid");
    session?.onStop();
  };

  const screenFocused = useIsFocused();
  const sendable = !dictation.recording && !sending && hasContent && canSend && !busy;
  useKeyCommand("send", screenFocused && sendable ? submit : undefined);
  const stoppable = session !== undefined && session.running && !session.stopping;
  useKeyCommand("stop", screenFocused && stoppable ? stop : undefined);

  const keyboardInset = useAnimatedStyle(() => ({
    paddingBottom: insets.bottom * (1 - keyboard.progress.get()),
  }));

  const attachmentStripStyle = useAnimatedStyle(() => ({ height: attachmentsHeight.get() }));

  return (
    <Animated.View style={keyboardInset}>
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
      <View onLayout={(event) => notesHeight.set(event.nativeEvent.layout.height)}>
        {noted ? (
          <Inset>
            <html.div style={styles.notes}>
              {session === undefined ? null : (
                <ComposerControls
                  session={session}
                  switchesHead={switchesHead}
                  hinted={hinted}
                  delivery={delivery}
                />
              )}
              {preparing ? (
                <html.div style={styles.status} aria-live="polite">
                  <Loader size={iconSizes.status} color={theme.secondaryLabel} />
                  <html.span style={textStyles.meta}>Preparing photo…</html.span>
                </html.div>
              ) : atLimit ? (
                <html.p style={[textStyles.meta, styles.line]}>
                  {`Up to ${String(MAX_ATTACHMENTS)} photos`}
                </html.p>
              ) : null}
              {pending === undefined ? null : <WaitingStartStrip starts={pending} />}
              {error === undefined ? (
                notice === undefined ? null : (
                  <html.p role="status" style={[textStyles.meta, styles.line]}>
                    {notice}
                  </html.p>
                )
              ) : (
                <html.p role="alert" style={[textStyles.meta, textTones.errorInk, styles.line]}>
                  {error}
                </html.p>
              )}
            </html.div>
          </Inset>
        ) : null}
      </View>
      <Bar align="end">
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
        <View style={field.capsule}>
          <GlassSurface interactive>
            <Animated.View style={[field.strip, attachmentStripStyle]}>
              <View
                onLayout={(event) =>
                  attachmentsHeight.set(withTiming(event.nativeEvent.layout.height, STRIP.timing))
                }
                style={images.length === 0 && !attachments.reserved ? undefined : field.thumbs}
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
                <View style={field.recording} role="status">
                  <html.span style={[textStyles.code, textTones.secondaryLabel, styles.elapsed]}>
                    {formatElapsed(dictation.elapsed)}
                  </html.span>
                  <View style={field.waveform} pointerEvents="none">
                    {dictation.levels.map((sample, index) => (
                      <View
                        key={index}
                        style={[
                          field.waveBar,
                          { height: waveHeight(sample), backgroundColor: theme.link },
                        ]}
                      />
                    ))}
                  </View>
                </View>
              ) : null}
              <View style={field.row}>
                <View style={field.text}>
                  <TextInput
                    ref={fieldRef}
                    style={[
                      field.input,
                      {
                        minHeight: inputLineHeight,
                        maxHeight: inputLineHeight * COMPOSER.maxLines,
                        color: dictation.recording ? theme.link : theme.label,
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
                    placeholderTextColor={theme.secondaryLabel}
                    selectionColor={theme.link}
                    editable={(target.kind === "session" || !sending) && !dictation.recording}
                    multiline
                    submitBehavior="newline"
                    returnKeyType="default"
                    keyboardAppearance={dark ? "dark" : "light"}
                    accessibilityLabel={placeholder}
                  />
                </View>
                <ComposerActions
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
                  canSend={canSend}
                  busy={busy}
                  onSend={() => {
                    if (!busy) submit();
                  }}
                  running={running}
                  stopping={session?.stopping === true}
                  onStop={stop}
                />
              </View>
            </View>
          </GlassSurface>
        </View>
      </Bar>
      {attachments.shown ? (
        <AttachmentsMenu
          attachments={attachments}
          card={card}
          onCapture={(image) => {
            haptic("light");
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
  capsule: { flexGrow: 1, flexShrink: 1, flexBasis: 0 },
  strip: { overflow: "hidden" },
  thumbs: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: STRIP.gap,
    paddingTop: STRIP.inset,
    paddingStart: STRIP.inset,
    paddingEnd: STRIP.inset,
    paddingBottom: STRIP.bottom,
  },
  slot: { width: STRIP.thumb, height: STRIP.thumb },
  recording: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    paddingStart: FIELD.inset,
    paddingTop: FIELD.textBlock,
  },
  waveform: {
    flexDirection: "row",
    alignItems: "center",
    gap: WAVE.gap,
    height: iconSizes.status,
    overflow: "hidden",
  },
  waveBar: { width: WAVE.bar, borderRadius: WAVE.bar / 2 },
  row: { flexDirection: "row", alignItems: "flex-end" },
  text: {
    flex: 1,
    minWidth: 0,
    minHeight: COMPOSER.height,
    justifyContent: "center",
    paddingStart: FIELD.inset,
    paddingVertical: FIELD.textBlock,
  },
  input: {
    minWidth: 0,
    fontSize: typeScale.body.fontSize,
    lineHeight: typeScale.body.lineHeight,
    padding: 0,
    textAlignVertical: "top",
    alignSelf: "stretch",
  },
});

const styles = css.create({
  notes: {
    display: "flex",
    flexDirection: "column",
    gap: space.tight,
    paddingTop: space.control,
    paddingInlineStart: sizes.target + space.control * 2,
  },
  status: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.glyphLabel,
  },
  line: { margin: 0, textAlign: "start" },
  elapsed: { fontVariant: "tabular-nums" },
});
