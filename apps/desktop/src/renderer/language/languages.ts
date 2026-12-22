const LANGUAGES: readonly {
  readonly label: string;
  readonly extensions: readonly string[];
  readonly names?: readonly string[];
}[] = [
  { label: "Go", extensions: ["go"], names: ["go.mod", "go.work"] },
  {
    label: "TypeScript and JavaScript",
    extensions: ["ts", "tsx", "js", "jsx", "mts", "cts", "mjs", "cjs"],
  },
  { label: "Rust", extensions: ["rs"] },
  { label: "C and C++", extensions: ["c", "h", "cc", "cpp", "cxx", "hpp", "m", "mm"] },
  { label: "Swift", extensions: ["swift"] },
  { label: "Python", extensions: ["py"] },
];

/** The name of the language a file is in, for the languages the server has a language server for. */
export function servedLanguage(path: string): string | undefined {
  const file = path.slice(path.lastIndexOf("/") + 1);
  const extension = file.slice(file.lastIndexOf(".") + 1).toLowerCase();

  return LANGUAGES.find(
    (language) =>
      language.names?.includes(file) === true || language.extensions.includes(extension),
  )?.label;
}
