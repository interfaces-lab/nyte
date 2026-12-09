import { useEffect, useEffectEvent, useReducer, useRef, useState } from "react";
import { useIsFocused } from "expo-router";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import {
  hostUnavailableReason,
  queuedSendCopy,
  queuedStartCopy,
} from "../computers/host-status.ts";
import { useDelivery } from "../settings/preferences.ts";
import { useDrawer } from "../ui/drawer.tsx";
import { useKeyCommand } from "../ui/key-commands.ts";
import { acceptSuggestion, useCompletions } from "./completions.ts";
import type { CompletionSource, Suggestion } from "./completions.ts";
import {
  composerReducer,
  composerStatus,
  INITIAL_COMPOSER,
  trailingAction,
} from "./composer-state.ts";
import type { ComposerTarget } from "./composer-target.ts";
import type { Projects } from "./projects.ts";
import type { CardGeometry } from "./composer-geometry.ts";
import { useSubmit } from "./composer-submit.ts";
import { useDictation } from "./dictation.ts";
import { useChatDraft, useStagedFiles, useStagedPhotos } from "./drafts.ts";
import { useAttachments, errorText } from "./use-attachments.ts";

/**
 * The composer's one model: the draft and its staged photos and files, kept in the host's store, and a
 * reducer for what the composer is doing and the one message it shows. Everything the capsule and
 * its notes draw is derived here.
 */
export function useComposer(target: ComposerTarget, card: CardGeometry, shortcutsEnabled = true) {
  const { client, host } = useHost();
  const status = useHostStatus().status;
  const drawer = useDrawer();
  const sessionId = target.kind === "session" ? target.sessionId : undefined;
  const [draft, setDraft] = useChatDraft(sessionId);
  const staged = useStagedPhotos(sessionId);
  const stagedFiles = useStagedFiles(sessionId);
  const [state, dispatch] = useReducer(composerReducer, INITIAL_COMPOSER);
  const [caret, setCaret] = useState(draft.length);
  const [focused, setFocused] = useState(false);
  const delivery = useDelivery().value;
  const routeFocused = useIsFocused();
  const screenFocused = routeFocused && shortcutsEnabled && drawer?.open !== true;
  const [placedCaret, setPlacedCaret] = useState<{ draft: string; caret: number }>();
  const previousSession = useRef(sessionId);
  const dictatingRequest = useRef(false);
  const photos = staged.photos;
  const files = stagedFiles.files;
  const running = target.kind === "session" && target.running;
  const stopping = target.kind === "session" && target.stopping;
  const phase = state.phase;

  const activeFocus = focused && routeFocused;

  const { completion, commands } = useCompletions(
    client,
    completionSource(target),
    draft,
    caret,
    activeFocus && screenFocused,
  );

  const dictation = useDictation({
    onTranscript: (transcript) => {
      const base = phase.kind === "dictating" ? phase.base : "";
      const next = base === "" || transcript === "" ? base + transcript : `${base} ${transcript}`;
      setDraft(next);
      setCaret(next.length);
    },
    onEnd: (failure) => {
      dictatingRequest.current = false;
      dispatch(failure === undefined ? { kind: "settle" } : { kind: "fail", text: failure });
    },
  });

  const attachments = useAttachments({
    sessionId,
    photos,
    files,
    updatePhotos: staged.update,
    updateFiles: stagedFiles.update,
    idle: phase.kind === "idle",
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
    if (previousSession.current === sessionId) return;
    previousSession.current = sessionId;
    resetForSession();
  }, [sessionId]);

  const dismissOnLeave = useEffectEvent(() => {
    attachments.dismiss();
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- dismisses overlays when a tab or pushed screen loses focus
  useEffect(() => {
    if (!routeFocused) dismissOnLeave();
  }, [routeFocused]);

  const send = useSubmit({
    target,
    draft,
    photos,
    files,
    commands,
    delivery,
    dispatch,
    setDraft,
    updatePhotos: staged.update,
    updateFiles: stagedFiles.update,
  });

  const submit = () => {
    attachments.dismiss();
    send();
  };

  const away = hostUnavailableReason(status, host.name);
  const attached = photos.length + files.length;
  const preparing = attachments.preparing;
  const hasContent = draft.trim() !== "" || attached > 0 || preparing;
  const blocked = hasContent
    ? sendBlock(target, attached > 0 || preparing, away, host.name)
    : undefined;
  const queued = hasContent && blocked === undefined && away !== undefined;
  const trailing = trailingAction({
    phase,
    hasContent,
    preparing,
    blocked: blocked !== undefined,
    running,
    stopping,
    delivery,
  });

  const stop = () => {
    if (target.kind === "session") target.onStop();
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
    status: composerStatus({
      state,
      sessionError: target.kind === "session" ? target.error : undefined,
      blocked,
      queued: queued ? queuedCopy(target, host.name) : undefined,
      atLimit: attachments.remaining <= 0,
    }),
    steering: running && hasContent,
    expanded: activeFocus || hasContent || phase.kind !== "idle",
    choosesHead:
      (activeFocus || phase.kind === "dictating") &&
      target.kind === "session" &&
      target.heads.length > 1,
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
        setDraft(text);
      },
      onSelectionChange: (end: number) => setCaret(end),
      onFocus: () => setFocused(true),
      onBlur: () => setFocused(false),
    },
    accept: (suggestion: Suggestion) => {
      if (completion === undefined) return;
      const next = acceptSuggestion(draft, completion.trigger, suggestion);
      setPlacedCaret(next);
      setDraft(next.draft);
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

function completionSource(target: ComposerTarget): CompletionSource {
  if (target.kind === "session") {
    return { kind: "session", workspace: target.workspace, catalog: target.catalog };
  }

  const projects = target.projects;

  return { kind: "project", id: projects.kind === "ready" ? projects.chosen?.id : undefined };
}

function sendBlock(
  target: ComposerTarget,
  hasAttachments: boolean,
  away: string | undefined,
  host: string,
): string | undefined {
  if (target.kind === "new") {
    const reason = projectBlock(target.projects, host);

    if (reason !== undefined) return reason;
  }

  return hasAttachments && away !== undefined ? `Attachments need ${host}. ${away}` : undefined;
}

function projectBlock(projects: Projects, host: string): string | undefined {
  switch (projects.kind) {
    case "loading":
      return "Loading projects\u2026";
    case "failed":
      return "Projects didn't load.";
    case "ready":
      if (projects.available.length === 0) return `No projects on ${host} yet.`;

      return projects.chosen === undefined ? "Choose a project first." : undefined;
    default: {
      const exhaustive: never = projects;

      return exhaustive;
    }
  }
}

function queuedCopy(target: ComposerTarget, host: string): string {
  return target.kind === "session" ? queuedSendCopy(host) : queuedStartCopy(host);
}
