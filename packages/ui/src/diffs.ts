export {
  DEFAULT_CODE_VIEW_LAYOUT,
  getFiletypeFromFileName,
  getHighlighterIfLoaded,
  parseDiffFromFile,
  parsePatchFiles,
  preloadHighlighter,
  registerCustomTheme,
} from "@pierre/diffs";

export type {
  CodeViewLineSelection,
  CodeViewSearch,
  FileContents,
  FileDiffLoadedFiles,
  FileDiffMetadata,
  FileDiffOptions,
  LineAnnotation,
  PostRenderPhase,
  SelectedLineRange,
  SupportedLanguages,
  TokenEventBase,
} from "@pierre/diffs";
