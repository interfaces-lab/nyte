export {
  compileSearchQuery,
  DEFAULT_CODE_VIEW_LAYOUT,
  EXTENSION_TO_FILE_FORMAT,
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
  SearchParams,
  SearchSession,
  SelectedLineRange,
  SupportedLanguages,
  TokenEventBase,
} from "@pierre/diffs";
