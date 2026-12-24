// Written by kit/boards.mjs from kit/scenes/chat-editing.mjs.
import { MarkdownDocument as MarkdownDocumentDrawn } from "../kit/out/scenes/markdown-document.js";
import { MarkdownDocumentEditDiagram as MarkdownDocumentEditDiagramDrawn } from "../kit/out/scenes/markdown-document-edit-diagram.js";
import { MarkdownDocumentDiagramSource as MarkdownDocumentDiagramSourceDrawn } from "../kit/out/scenes/markdown-document-diagram-source.js";
import { MarkdownDocumentImages as MarkdownDocumentImagesDrawn } from "../kit/out/scenes/markdown-document-images.js";
import { CodeEditorCommands as CodeEditorCommandsDrawn } from "../kit/out/scenes/code-editor-commands.js";
import { TreeDrop as TreeDropDrawn } from "../kit/out/scenes/tree-drop.js";
import { TreeDropFailed as TreeDropFailedDrawn } from "../kit/out/scenes/tree-drop-failed.js";
import { ComposerDraggingMention as ComposerDraggingMentionDrawn } from "../kit/out/scenes/composer-dragging-mention.js";

export function MarkdownDocument() {
  return <MarkdownDocumentDrawn />;
}

export function MarkdownDocumentEditDiagram() {
  return <MarkdownDocumentEditDiagramDrawn />;
}

export function MarkdownDocumentDiagramSource() {
  return <MarkdownDocumentDiagramSourceDrawn />;
}

export function MarkdownDocumentImages() {
  return <MarkdownDocumentImagesDrawn />;
}

export function CodeEditorCommands() {
  return <CodeEditorCommandsDrawn />;
}

export function TreeDrop() {
  return <TreeDropDrawn />;
}

export function TreeDropFailed() {
  return <TreeDropFailedDrawn />;
}

export function ComposerDraggingMention() {
  return <ComposerDraggingMentionDrawn />;
}
