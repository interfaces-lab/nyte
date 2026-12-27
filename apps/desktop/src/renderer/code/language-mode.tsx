import { Button } from "@nyte-ai/ui/button";
import { Command } from "@nyte-ai/ui/command";
import { getFiletypeFromFileName } from "@nyte-ai/ui/diffs";
import { FileTypeIcon, FileTypeIconSprite } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import { create } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { CODE_LANGUAGES } from "./code-languages.ts";
import type { CodeLanguage } from "./code-languages.ts";
import { chooseFileLanguage, useFileLanguage } from "./file-languages.ts";
import { baseName } from "./format.ts";

/** The language a file is shown as, in the status bar. Clicking it picks another, which colours the file as that language; its language tools still go by its name. */
export function LanguageMode({ path }: { readonly path: string }): ReactElement {
  const [query, setQuery] = useState<string>();
  const chosen = useFileLanguage(path);
  const named = getFiletypeFromFileName(path);
  const needle = (query ?? "").trim().toLowerCase();
  const auto = "auto detect".includes(needle);
  const begins = (language: CodeLanguage): boolean =>
    language.name.toLowerCase().startsWith(needle) || language.id.startsWith(needle);
  const languages = CODE_LANGUAGES.filter(
    (language) => language.name.toLowerCase().includes(needle) || language.id.includes(needle),
  ).toSorted((left, right) => Number(begins(right)) - Number(begins(left)));

  return (
    <>
      <Button size="xs" variant="ghost" title="Select Language Mode" onClick={() => setQuery("")}>
        <bdi>{chosen?.name ?? languageLabelForPath(path)}</bdi>
      </Button>
      <Command.Root
        open={query !== undefined}
        onOpenChange={(open) => {
          if (!open) setQuery(undefined);
        }}
      >
        <Command.Popup
          title="Select language mode"
          items={[...(auto ? ["auto"] : []), ...languages.map((language) => language.id)]}
          value={query ?? ""}
          onValueChange={setQuery}
          xstyle={styles.picker}
        >
          <FileTypeIconSprite />
          <Command.Input aria-label="Select language mode" placeholder="Select Language Mode" />
          <Command.List aria-label="Languages">
            <Command.Empty>
              <p>No language matches.</p>
            </Command.Empty>
            {auto && (
              <Command.Group>
                <Command.Item
                  value="auto"
                  leading={<Icon name="sparkle" size="md" />}
                  meta={languageLabelForPath(path)}
                  onClick={() => {
                    setQuery(undefined);
                    chooseFileLanguage(path, undefined);
                  }}
                >
                  Auto Detect
                </Command.Item>
              </Command.Group>
            )}
            {languages.length > 0 && (
              <Command.Group heading="Languages">
                {languages.map((language) => (
                  <Command.Item
                    key={language.id}
                    value={language.id}
                    leading={<FileTypeIcon path={language.file} />}
                    meta={
                      language.id === (chosen?.id ?? named)
                        ? `${language.id}, current`
                        : language.id
                    }
                    onClick={() => {
                      setQuery(undefined);
                      chooseFileLanguage(path, language.id === named ? undefined : language);
                    }}
                  >
                    {language.name}
                  </Command.Item>
                ))}
              </Command.Group>
            )}
          </Command.List>
        </Command.Popup>
      </Command.Root>
    </>
  );
}

const LANGUAGE_BY_EXTENSION: Readonly<Record<string, string>> = {
  ts: "TypeScript",
  mts: "TypeScript",
  cts: "TypeScript",
  tsx: "TypeScript React",
  js: "JavaScript",
  mjs: "JavaScript",
  cjs: "JavaScript",
  jsx: "JavaScript React",
  go: "Go",
  rs: "Rust",
  py: "Python",
  json: "JSON",
  jsonc: "JSON with Comments",
  md: "Markdown",
  mdx: "MDX",
  html: "HTML",
  htm: "HTML",
  css: "CSS",
  scss: "SCSS",
  yaml: "YAML",
  yml: "YAML",
  toml: "TOML",
  sh: "Shell",
  bash: "Shell",
  zsh: "Shell",
  sql: "SQL",
  graphql: "GraphQL",
  gql: "GraphQL",
  c: "C",
  h: "C",
  cc: "C++",
  cpp: "C++",
  cxx: "C++",
  hpp: "C++",
  java: "Java",
  kt: "Kotlin",
  kts: "Kotlin",
  swift: "Swift",
  rb: "Ruby",
  php: "PHP",
  xml: "XML",
  svg: "SVG",
  zig: "Zig",
  lua: "Lua",
  proto: "Protocol Buffers",
  mod: "Go Module",
  sum: "Go Sum",
};

const LANGUAGE_BY_BASENAME: Readonly<Record<string, string>> = {
  dockerfile: "Dockerfile",
  makefile: "Makefile",
  gnumakefile: "Makefile",
  "cmakelists.txt": "CMake",
  "go.mod": "Go Module",
  "go.work": "Go Workspace",
};

function languageLabelForPath(path: string): string {
  const base = baseName(path).toLowerCase();
  const named = LANGUAGE_BY_BASENAME[base];

  if (named !== undefined) return named;

  const dot = base.lastIndexOf(".");

  if (dot <= 0 || dot === base.length - 1) return "Plain Text";

  return LANGUAGE_BY_EXTENSION[base.slice(dot + 1)] ?? "Plain Text";
}

const styles = create({
  picker: {
    width: "min(440px, 100%)",
    maxHeight: "min(400px, 100%)",
  },
});
