export type OpenFile = {
  readonly path: string;
  readonly name: string;
  readonly preview: boolean;
  readonly unsaved: boolean;
};

/** The files open in one editor panel. */
export type EditorSession = {
  readonly files: () => readonly OpenFile[];
  readonly active: () => string | null;
  readonly activate: (path: string) => void;
  readonly keepOpen: (path: string) => void;
  readonly save: (path: string) => Promise<void>;
  readonly close: (path: string) => void;
};
