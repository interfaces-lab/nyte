// Written by kit/boards.mjs from kit/scenes/code-editor.mjs.
import { CodePane as CodePaneDrawn } from "../kit/out/scenes/code-pane.js";
import { CodePaneEmpty as CodePaneEmptyDrawn } from "../kit/out/scenes/code-pane-empty.js";
import { CodePanePreviewTab as CodePanePreviewTabDrawn } from "../kit/out/scenes/code-pane-preview-tab.js";
import { CodePaneMarkdown as CodePaneMarkdownDrawn } from "../kit/out/scenes/code-pane-markdown.js";
import { CodePaneDiffTab as CodePaneDiffTabDrawn } from "../kit/out/scenes/code-pane-diff-tab.js";
import { CodePaneDiffSideBySide as CodePaneDiffSideBySideDrawn } from "../kit/out/scenes/code-pane-diff-side-by-side.js";
import { CodePaneSplit as CodePaneSplitDrawn } from "../kit/out/scenes/code-pane-split.js";
import { CodePaneMaximized as CodePaneMaximizedDrawn } from "../kit/out/scenes/code-pane-maximized.js";
import { CodePaneLimit as CodePaneLimitDrawn } from "../kit/out/scenes/code-pane-limit.js";
import { CodePaneUnsaved as CodePaneUnsavedDrawn } from "../kit/out/scenes/code-pane-unsaved.js";
import { CodePaneHasErrors as CodePaneHasErrorsDrawn } from "../kit/out/scenes/code-pane-has-errors.js";
import { CodePaneDeleted as CodePaneDeletedDrawn } from "../kit/out/scenes/code-pane-deleted.js";
import { CodePaneConflict as CodePaneConflictDrawn } from "../kit/out/scenes/code-pane-conflict.js";
import { CodePaneDragging as CodePaneDraggingDrawn } from "../kit/out/scenes/code-pane-dragging.js";
import { CodePaneTabError as CodePaneTabErrorDrawn } from "../kit/out/scenes/code-pane-tab-error.js";
import { CodeDocument as CodeDocumentDrawn } from "../kit/out/scenes/code-document.js";
import { CodeDocumentLoading as CodeDocumentLoadingDrawn } from "../kit/out/scenes/code-document-loading.js";
import { CodeDocumentError as CodeDocumentErrorDrawn } from "../kit/out/scenes/code-document-error.js";
import { CodeDocumentMarkdown as CodeDocumentMarkdownDrawn } from "../kit/out/scenes/code-document-markdown.js";
import { CodeDocumentMarkdownSource as CodeDocumentMarkdownSourceDrawn } from "../kit/out/scenes/code-document-markdown-source.js";
import { CodeBreadcrumbs as CodeBreadcrumbsDrawn } from "../kit/out/scenes/code-breadcrumbs.js";
import { CodeBreadcrumbsFile as CodeBreadcrumbsFileDrawn } from "../kit/out/scenes/code-breadcrumbs-file.js";
import { CodeBreadcrumbsSymbols as CodeBreadcrumbsSymbolsDrawn } from "../kit/out/scenes/code-breadcrumbs-symbols.js";
import { CodeBreadcrumbsEmptyFolder as CodeBreadcrumbsEmptyFolderDrawn } from "../kit/out/scenes/code-breadcrumbs-empty-folder.js";
import { CodeBreadcrumbsNoSiblings as CodeBreadcrumbsNoSiblingsDrawn } from "../kit/out/scenes/code-breadcrumbs-no-siblings.js";
import { CodeReview as CodeReviewDrawn } from "../kit/out/scenes/code-review.js";
import { CodeReviewOneEdit as CodeReviewOneEditDrawn } from "../kit/out/scenes/code-review-one-edit.js";
import { CodeReviewDone as CodeReviewDoneDrawn } from "../kit/out/scenes/code-review-done.js";
import { CodeReviewTooLarge as CodeReviewTooLargeDrawn } from "../kit/out/scenes/code-review-too-large.js";
import { CodeReviewBusy as CodeReviewBusyDrawn } from "../kit/out/scenes/code-review-busy.js";
import { CodeReviewConflict as CodeReviewConflictDrawn } from "../kit/out/scenes/code-review-conflict.js";
import { CodeReviewFailed as CodeReviewFailedDrawn } from "../kit/out/scenes/code-review-failed.js";
import { CodeDiff as CodeDiffDrawn } from "../kit/out/scenes/code-diff.js";
import { CodeDiffLoading as CodeDiffLoadingDrawn } from "../kit/out/scenes/code-diff-loading.js";
import { CodeDiffEmpty as CodeDiffEmptyDrawn } from "../kit/out/scenes/code-diff-empty.js";
import { CodeDiffBinary as CodeDiffBinaryDrawn } from "../kit/out/scenes/code-diff-binary.js";
import { CodeDiffError as CodeDiffErrorDrawn } from "../kit/out/scenes/code-diff-error.js";
import { CodeFind as CodeFindDrawn } from "../kit/out/scenes/code-find.js";
import { CodeFindOnly as CodeFindOnlyDrawn } from "../kit/out/scenes/code-find-only.js";
import { CodeFindEmpty as CodeFindEmptyDrawn } from "../kit/out/scenes/code-find-empty.js";
import { CodeFindNoResults as CodeFindNoResultsDrawn } from "../kit/out/scenes/code-find-no-results.js";
import { CodeFindInvalidPattern as CodeFindInvalidPatternDrawn } from "../kit/out/scenes/code-find-invalid-pattern.js";
import { CodeProblems as CodeProblemsDrawn } from "../kit/out/scenes/code-problems.js";
import { CodeProblemsEmpty as CodeProblemsEmptyDrawn } from "../kit/out/scenes/code-problems-empty.js";
import { CodeProblemsNoErrors as CodeProblemsNoErrorsDrawn } from "../kit/out/scenes/code-problems-no-errors.js";
import { CodeProblemsNoWarnings as CodeProblemsNoWarningsDrawn } from "../kit/out/scenes/code-problems-no-warnings.js";

export function CodePane() {
  return <CodePaneDrawn />;
}

export function CodePaneEmpty() {
  return <CodePaneEmptyDrawn />;
}

export function CodePanePreviewTab() {
  return <CodePanePreviewTabDrawn />;
}

export function CodePaneMarkdown() {
  return <CodePaneMarkdownDrawn />;
}

export function CodePaneDiffTab() {
  return <CodePaneDiffTabDrawn />;
}

export function CodePaneDiffSideBySide() {
  return <CodePaneDiffSideBySideDrawn />;
}

export function CodePaneSplit() {
  return <CodePaneSplitDrawn />;
}

export function CodePaneMaximized() {
  return <CodePaneMaximizedDrawn />;
}

export function CodePaneLimit() {
  return <CodePaneLimitDrawn />;
}

export function CodePaneUnsaved() {
  return <CodePaneUnsavedDrawn />;
}

export function CodePaneHasErrors() {
  return <CodePaneHasErrorsDrawn />;
}

export function CodePaneDeleted() {
  return <CodePaneDeletedDrawn />;
}

export function CodePaneConflict() {
  return <CodePaneConflictDrawn />;
}

export function CodePaneDragging() {
  return <CodePaneDraggingDrawn />;
}

export function CodePaneTabError() {
  return <CodePaneTabErrorDrawn />;
}

export function CodeDocument() {
  return <CodeDocumentDrawn />;
}

export function CodeDocumentLoading() {
  return <CodeDocumentLoadingDrawn />;
}

export function CodeDocumentError() {
  return <CodeDocumentErrorDrawn />;
}

export function CodeDocumentMarkdown() {
  return <CodeDocumentMarkdownDrawn />;
}

export function CodeDocumentMarkdownSource() {
  return <CodeDocumentMarkdownSourceDrawn />;
}

export function CodeBreadcrumbs() {
  return <CodeBreadcrumbsDrawn />;
}

export function CodeBreadcrumbsFile() {
  return <CodeBreadcrumbsFileDrawn />;
}

export function CodeBreadcrumbsSymbols() {
  return <CodeBreadcrumbsSymbolsDrawn />;
}

export function CodeBreadcrumbsEmptyFolder() {
  return <CodeBreadcrumbsEmptyFolderDrawn />;
}

export function CodeBreadcrumbsNoSiblings() {
  return <CodeBreadcrumbsNoSiblingsDrawn />;
}

export function CodeReview() {
  return <CodeReviewDrawn />;
}

export function CodeReviewOneEdit() {
  return <CodeReviewOneEditDrawn />;
}

export function CodeReviewDone() {
  return <CodeReviewDoneDrawn />;
}

export function CodeReviewTooLarge() {
  return <CodeReviewTooLargeDrawn />;
}

export function CodeReviewBusy() {
  return <CodeReviewBusyDrawn />;
}

export function CodeReviewConflict() {
  return <CodeReviewConflictDrawn />;
}

export function CodeReviewFailed() {
  return <CodeReviewFailedDrawn />;
}

export function CodeDiff() {
  return <CodeDiffDrawn />;
}

export function CodeDiffLoading() {
  return <CodeDiffLoadingDrawn />;
}

export function CodeDiffEmpty() {
  return <CodeDiffEmptyDrawn />;
}

export function CodeDiffBinary() {
  return <CodeDiffBinaryDrawn />;
}

export function CodeDiffError() {
  return <CodeDiffErrorDrawn />;
}

export function CodeFind() {
  return <CodeFindDrawn />;
}

export function CodeFindOnly() {
  return <CodeFindOnlyDrawn />;
}

export function CodeFindEmpty() {
  return <CodeFindEmptyDrawn />;
}

export function CodeFindNoResults() {
  return <CodeFindNoResultsDrawn />;
}

export function CodeFindInvalidPattern() {
  return <CodeFindInvalidPatternDrawn />;
}

export function CodeProblems() {
  return <CodeProblemsDrawn />;
}

export function CodeProblemsEmpty() {
  return <CodeProblemsEmptyDrawn />;
}

export function CodeProblemsNoErrors() {
  return <CodeProblemsNoErrorsDrawn />;
}

export function CodeProblemsNoWarnings() {
  return <CodeProblemsNoWarningsDrawn />;
}
