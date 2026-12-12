import { useEffect, useEffectEvent, useReducer, useRef, useState } from "react";
import { useIsFocused } from "expo-router";
import { EDIT_ENDED_NOTICES, textEditLost } from "@nyte-ai/sdk/view";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { hostUnavailableReason, queuedSendCopy } from "../computers/host-status.ts";
import { useDelivery } from "../settings/preferences.ts";
import { useDrawer } from "../ui/drawer.tsx";
import { useKeyCommand } from "../ui/key-commands.ts";
import { acceptSuggestion, useCompletions } from "./completions.ts";
import type { Suggestion } from "./completions.ts";
import {
  composerReducer,
  composerStatus,
  INITIAL_COMPOSER,
  trailingAction,
} from "./composer-state.ts";
import { targetChat } from "./composer-target.ts";
import type { ComposerTarget } from "./composer-target.ts";
import type { Projects } from "./projects.ts";
import type { CardGeometry } from "./composer-geometry.ts";
import { useSubmit } from "./composer-submit.ts";
import { useDictation } from "./dictation.ts";
import {
  closeTextEdit,
  useChatDraft,
  useStagedFiles,
  useStagedPhotos,
  useTextEdit,
} from "./drafts.ts";
import { useAttachments, errorText } from "./use-attachments.ts";

/**
 * The composer's one model: the draft and its staged photos and files, kept in the server's store,
 * the message open for editing in the draft's place, if any, and a reducer for what the composer
 * is doing and the one message it shows. Everything the capsule and its notes draw is derived here.
 */
export function useComposer(target: ComposerTarget, card: CardGeometry, shortcutsEnabled = true) {
  const { connection, host, store } = useHost();
  const status = useHostStatus().status;
  const drawer = useDrawer();
  const chat = targetChat(target);
  const answering = target.kind === "chat" ? target.answering : undefined;
  const [savedDraft, setDraft] = useChatDraft(chat);
  const [edit, setEdit] = useTextEdit(chat);
  const draft = answering?.text ?? edit?.text ?? savedDraft;
  const setText = (text: string) => {
    if (answering !== undefined) answering.change(text);
    else if (edit === undefined) setDraft(text);
    else setEdit({ ...edit, text });
  };
  const staged = useStagedPhotos(chat);
  const stagedFiles = useStagedFiles(chat);
  const [state, dispatch] = useReducer(composerReducer, INITIAL_COMPOSER);
  const [caret, setCaret] = useState(draft.length);
  const [focused, setFocused] = useState(false);
  const delivery = useDelivery().value;
  const routeFocused = useIsFocused();
  const screenFocused = routeFocused && shortcutsEnabled && drawer?.open !== true;
  const [placedCaret, setPlacedCaret] = useState<{ draft: string; caret: number }>();
  const previousChat = useRef(chat);
  const dictatingRequest = useRef(false);
  const photos = staged.photos;
  const files = stagedFiles.files;
  const running = target.kind === "chat" && target.running;
  const stopControl = target.kind === "chat" ? target.stop : "stop";
  const stopping = stopControl === "stopping";
  const phase = state.phase;

  const activeFocus = focused && routeFocused;

  const { completion, commands } = useCompletions(
    connection,
    { folder: completionFolder(target) },
    draft,
    caret,
    activeFocus && screenFocused && answering === undefined,
  );

  const dictation = useDictation({
    onTranscript: (transcript) => {
      const base = phase.kind === "dictating" ? phase.base : "";
      const next = base === "" || transcript === "" ? base + transcript : `${base} ${transcript}`;
      setText(next);
      setCaret(next.length);
    },
    onEnd: (failure) => {
      dictatingRequest.current = false;
      dispatch(failure === undefined ? { kind: "settle" } : { kind: "fail", text: failure });
    },
  });

  const attachments = useAttachments({
    sessionId: chat,
    photos,
    files,
    updatePhotos: staged.update,
    updateFiles: stagedFiles.update,
    idle: phase.kind === "idle" && answering === undefined,
    dispatch,
    card,
  });

  const resetForSession = useEffectEvent(() => {
    dictatingRequest.current = false;
    dictation.abort();
    attachments.reset();
    dispatch({ kind: "reset" });
    setFocused(false);
    setPlacedCaret(undefined);
    setCaret(draft.length);
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- resets transient composer state when an iPad split view switches chats
  useEffect(() => {
    if (previousChat.current === chat) return;
    previousChat.current = chat;
    resetForSession();
  }, [chat]);

  const lost =
    chat !== undefined &&
    edit !== undefined &&
    target.kind === "chat" &&
    textEditLost(edit, target.inbox);

  const foldLostEdit = useEffectEvent(() => {
    if (chat === undefined) return;
    closeTextEdit(store.records, chat);
    dispatch({ kind: "fail", text: EDIT_ENDED_NOTICES.sent });
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the queued message open for editing landed or was removed: fold the edit into the draft kept in the store
  useEffect(() => {
    if (lost) foldLostEdit();
  }, [lost]);

  const dismissOnLeave = useEffectEvent(() => {
    attachments.dismiss();
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- dismisses overlays when a tab or pushed screen loses focus
  useEffect(() => {
    if (!routeFocused) dismissOnLeave();
  }, [routeFocused]);

  const away = hostUnavailableReason(status, host.name);

  const send = useSubmit({
    target,
    draft,
    photos,
    files,
    edit,
    commands,
    delivery,
    away,
    dispatch,
    setDraft,
    setEdit,
    updatePhotos: staged.update,
    updateFiles: stagedFiles.update,
  });

  const submit = () => {
    attachments.dismiss();

    if (answering === undefined) send();
    else if (!answering.blocked && answering.waits === undefined) answering.submit();
  };

  const attached = photos.length + files.length;
  const preparing = attachments.preparing;
  const hasContent =
    answering === undefined
      ? draft.trim() !== "" || attached > 0 || preparing || edit !== undefined
      : draft.trim() !== "";
  const blocked =
    hasContent && target.kind === "new" ? projectBlock(target.projects, host.name) : undefined;
  const queued =
    hasContent &&
    blocked === undefined &&
    away !== undefined &&
    edit === undefined &&
    answering === undefined;
  const answerWaits = hasContent ? answering?.waits : undefined;
  const trailing = trailingAction({
    phase,
    hasContent,
    preparing,
    blocked:
      blocked !== undefined ||
      edit?.saving === true ||
      answering?.blocked === true ||
      answerWaits !== undefined,
    running,
    stop: stopControl,
    delivery,
    editing: edit !== undefined && answering === undefined,
    ...(answering === undefined ? {} : { answer: { last: answering.last } }),
  });

  const stop = () => {
    if (target.kind === "chat") target.onStop();
  };

  useKeyCommand(
    "send",
    screenFocused && trailing.kind === "send" && !trailing.blocked ? submit : undefined,
  );
  useKeyCommand("stop", screenFocused && running && !stopping ? stop : undefined);

  return {
    target,
    card,
    delivery,
    draft,
    phase,
    attachments,
    completion,
    trailing,
    dictation,
    running,
    stopping,
    stopControl,
    answering: answering !== undefined,
    status: composerStatus({
      state,
      blocked: blocked ?? answerWaits,
      queued: queued ? queuedSendCopy(host.name) : undefined,
      atLimit: attachments.remaining <= 0,
    }),
    edit: answering === undefined ? edit : undefined,
    cancelEdit: () => {
      if (chat !== undefined) closeTextEdit(store.records, chat);
    },
    steering: running && hasContent && edit === undefined && answering === undefined,
    expanded: activeFocus || hasContent || phase.kind !== "idle",
    showsContext: (activeFocus || phase.kind === "dictating") && target.kind === "chat",
    field: {
      value: draft,
      screenFocused: routeFocused,
      placedCaret,
      onPlacedCaret: () => setPlacedCaret(undefined),
      // WARNING: a field that stops being editable resigns, which drops the keyboard; keep it editable while a send is in flight.
      editable: phase.kind !== "dictating",
      onChangeText: (text: string) => {
        const delta = text.length - draft.length;
        setCaret((current) =>
          current >= draft.length
            ? text.length
            : Math.max(0, Math.min(text.length, current + delta)),
        );
        setText(text);
      },
      onSelectionChange: (end: number) => setCaret(end),
      onFocus: () => setFocused(true),
      onBlur: () => setFocused(false),
    },
    accept: (suggestion: Suggestion) => {
      if (completion === undefined) return;
      const next = acceptSuggestion(draft, completion.trigger, suggestion);
      setPlacedCaret(next);
      setText(next.draft);
      setCaret(next.caret);
    },
    submit,
    stop,
    dictate: () => {
      if (phase.kind !== "idle" || dictatingRequest.current) return;
      dictatingRequest.current = true;
      attachments.dismiss();
      const base = draft.trimEnd();
      void dictation.start().then(
        (started) => {
          if (started.kind === "started") {
            dispatch({ kind: "dictate", base });

            return;
          }

          dictatingRequest.current = false;

          if (started.kind === "refused") dispatch({ kind: "fail", text: started.reason });
        },
        (cause: unknown) => {
          dictatingRequest.current = false;
          dispatch({
            kind: "fail",
            text: errorText(cause, "Couldn't start dictation. Try again."),
          });
        },
      );
    },
    stopDictation: dictation.stop,
  };
}

export type ComposerModel = ReturnType<typeof useComposer>;

function completionFolder(target: ComposerTarget): string | undefined {
  if (target.kind === "chat") return target.folder;
  const projects = target.projects;

  return projects.kind === "ready" ? projects.chosen?.path : undefined;
}

function projectBlock(projects: Projects, host: string): string | undefined {
  switch (projects.kind) {
    case "loading":
      return "Loading folders\u2026";
    case "failed":
      return "Folders didn't load.";
    case "ready":
      if (projects.available.length === 0) return `No folders on ${host} yet.`;

      return projects.chosen === undefined ? "Choose a folder first." : undefined;
    default: {
      const exhaustive: never = projects;

      return exhaustive;
    }
  }
}
