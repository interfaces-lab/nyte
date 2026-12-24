// Written by kit/boards.mjs from kit/scenes/code-sidebar.mjs.
import { CodeSearch as CodeSearchDrawn } from "../kit/out/scenes/code-search.js";
import { CodeSearchIdle as CodeSearchIdleDrawn } from "../kit/out/scenes/code-search-idle.js";
import { CodeSearchSearching as CodeSearchSearchingDrawn } from "../kit/out/scenes/code-search-searching.js";
import { CodeSearchLimited as CodeSearchLimitedDrawn } from "../kit/out/scenes/code-search-limited.js";
import { CodeSearchNoMatch as CodeSearchNoMatchDrawn } from "../kit/out/scenes/code-search-no-match.js";
import { CodeSearchError as CodeSearchErrorDrawn } from "../kit/out/scenes/code-search-error.js";
import { CodeChanges as CodeChangesDrawn } from "../kit/out/scenes/code-changes.js";
import { CodeChangesStaged as CodeChangesStagedDrawn } from "../kit/out/scenes/code-changes-staged.js";
import { CodeChangesCommitting as CodeChangesCommittingDrawn } from "../kit/out/scenes/code-changes-committing.js";
import { CodeChangesError as CodeChangesErrorDrawn } from "../kit/out/scenes/code-changes-error.js";
import { CodeChangesClean as CodeChangesCleanDrawn } from "../kit/out/scenes/code-changes-clean.js";
import { CodeChangesNotARepository as CodeChangesNotARepositoryDrawn } from "../kit/out/scenes/code-changes-not-a-repository.js";
import { CodeDiscard as CodeDiscardDrawn } from "../kit/out/scenes/code-discard.js";
import { CodeDiscardUntracked as CodeDiscardUntrackedDrawn } from "../kit/out/scenes/code-discard-untracked.js";
import { CodeDiscardPending as CodeDiscardPendingDrawn } from "../kit/out/scenes/code-discard-pending.js";
import { CodeDiscardError as CodeDiscardErrorDrawn } from "../kit/out/scenes/code-discard-error.js";

export function CodeSearch() {
  return <CodeSearchDrawn />;
}

export function CodeSearchIdle() {
  return <CodeSearchIdleDrawn />;
}

export function CodeSearchSearching() {
  return <CodeSearchSearchingDrawn />;
}

export function CodeSearchLimited() {
  return <CodeSearchLimitedDrawn />;
}

export function CodeSearchNoMatch() {
  return <CodeSearchNoMatchDrawn />;
}

export function CodeSearchError() {
  return <CodeSearchErrorDrawn />;
}

export function CodeChanges() {
  return <CodeChangesDrawn />;
}

export function CodeChangesStaged() {
  return <CodeChangesStagedDrawn />;
}

export function CodeChangesCommitting() {
  return <CodeChangesCommittingDrawn />;
}

export function CodeChangesError() {
  return <CodeChangesErrorDrawn />;
}

export function CodeChangesClean() {
  return <CodeChangesCleanDrawn />;
}

export function CodeChangesNotARepository() {
  return <CodeChangesNotARepositoryDrawn />;
}

export function CodeDiscard() {
  return <CodeDiscardDrawn />;
}

export function CodeDiscardUntracked() {
  return <CodeDiscardUntrackedDrawn />;
}

export function CodeDiscardPending() {
  return <CodeDiscardPendingDrawn />;
}

export function CodeDiscardError() {
  return <CodeDiscardErrorDrawn />;
}
