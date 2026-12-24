// Written by kit/boards.mjs from kit/scenes/chat-transcript.mjs.
import { Transcript as TranscriptDrawn } from "../kit/out/scenes/transcript.js";
import { TranscriptLoading as TranscriptLoadingDrawn } from "../kit/out/scenes/transcript-loading.js";
import { TranscriptEmpty as TranscriptEmptyDrawn } from "../kit/out/scenes/transcript-empty.js";
import { TranscriptLoadError as TranscriptLoadErrorDrawn } from "../kit/out/scenes/transcript-load-error.js";
import { TranscriptLoadingEarlier as TranscriptLoadingEarlierDrawn } from "../kit/out/scenes/transcript-loading-earlier.js";
import { TranscriptEarlierStalled as TranscriptEarlierStalledDrawn } from "../kit/out/scenes/transcript-earlier-stalled.js";
import { TranscriptEarlierStepsOfTurn as TranscriptEarlierStepsOfTurnDrawn } from "../kit/out/scenes/transcript-earlier-steps-of-turn.js";
import { TranscriptWorking as TranscriptWorkingDrawn } from "../kit/out/scenes/transcript-working.js";
import { TranscriptWorkingSlow as TranscriptWorkingSlowDrawn } from "../kit/out/scenes/transcript-working-slow.js";
import { TranscriptWaitingLabel as TranscriptWaitingLabelDrawn } from "../kit/out/scenes/transcript-waiting-label.js";
import { TranscriptRetrying as TranscriptRetryingDrawn } from "../kit/out/scenes/transcript-retrying.js";
import { TranscriptCompacting as TranscriptCompactingDrawn } from "../kit/out/scenes/transcript-compacting.js";
import { TranscriptSummarized as TranscriptSummarizedDrawn } from "../kit/out/scenes/transcript-summarized.js";
import { TranscriptUnread as TranscriptUnreadDrawn } from "../kit/out/scenes/transcript-unread.js";
import { TranscriptScrolledUp as TranscriptScrolledUpDrawn } from "../kit/out/scenes/transcript-scrolled-up.js";
import { TranscriptTopFade as TranscriptTopFadeDrawn } from "../kit/out/scenes/transcript-top-fade.js";
import { TranscriptMessageTooLong as TranscriptMessageTooLongDrawn } from "../kit/out/scenes/transcript-message-too-long.js";

export function Transcript() {
  return <TranscriptDrawn />;
}

export function TranscriptLoading() {
  return <TranscriptLoadingDrawn />;
}

export function TranscriptEmpty() {
  return <TranscriptEmptyDrawn />;
}

export function TranscriptLoadError() {
  return <TranscriptLoadErrorDrawn />;
}

export function TranscriptLoadingEarlier() {
  return <TranscriptLoadingEarlierDrawn />;
}

export function TranscriptEarlierStalled() {
  return <TranscriptEarlierStalledDrawn />;
}

export function TranscriptEarlierStepsOfTurn() {
  return <TranscriptEarlierStepsOfTurnDrawn />;
}

export function TranscriptWorking() {
  return <TranscriptWorkingDrawn />;
}

export function TranscriptWorkingSlow() {
  return <TranscriptWorkingSlowDrawn />;
}

export function TranscriptWaitingLabel() {
  return <TranscriptWaitingLabelDrawn />;
}

export function TranscriptRetrying() {
  return <TranscriptRetryingDrawn />;
}

export function TranscriptCompacting() {
  return <TranscriptCompactingDrawn />;
}

export function TranscriptSummarized() {
  return <TranscriptSummarizedDrawn />;
}

export function TranscriptUnread() {
  return <TranscriptUnreadDrawn />;
}

export function TranscriptScrolledUp() {
  return <TranscriptScrolledUpDrawn />;
}

export function TranscriptTopFade() {
  return <TranscriptTopFadeDrawn />;
}

export function TranscriptMessageTooLong() {
  return <TranscriptMessageTooLongDrawn />;
}
