export {
  compileSearchQuery,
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
  FileContents,
  FileDiffLoadedFiles,
  FileDiffMetadata,
  FileDiffOptions,
  LineAnnotation,
  PostRenderPhase,
  SearchPanelMode,
  SearchPanelView,
  SearchSession,
  SelectedLineRange,
  SupportedLanguages,
  TokenEventBase,
} from "@pierre/diffs";
