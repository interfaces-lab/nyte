import { Button } from "@nyte-ai/ui/button";
import { Command } from "@nyte-ai/ui/command";
import { getFiletypeFromFileName } from "@nyte-ai/ui/diffs";
import { FileTypeIcon, FileTypeIconSprite } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import { create } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { CODE_LANGUAGES, codeLanguage } from "./code-languages.ts";
import type { CodeLanguage } from "./code-languages.ts";
import { chooseFileLanguage, useFileLanguage } from "./file-languages.ts";

/** The language a file is shown as, in the status bar. Clicking it picks another, which colours the file as that language; its language tools still go by its name. */
export function LanguageMode({ path }: { readonly path: string }): ReactElement {
  const [query, setQuery] = useState<string>();
  const chosen = useFileLanguage(path);
  const named = codeLanguage(getFiletypeFromFileName(path));
  const shown = chosen ?? named;
  const needle = (query ?? "").trim().toLowerCase();
  const auto = "auto detect".includes(needle);
  const begins = (language: CodeLanguage): boolean =>
    language.name.toLowerCase().startsWith(needle) || language.id.startsWith(needle);
  const languages = CODE_LANGUAGES.filter(
    (language) =>
      language.name.toLowerCase().includes(needle) ||
      language.id.includes(needle) ||
      language.aliases.some((alias) => alias.includes(needle)),
  ).toSorted((left, right) => Number(begins(right)) - Number(begins(left)));

  return (
    <>
      <Button size="xs" variant="ghost" title="Select Language Mode" onClick={() => setQuery("")}>
        <bdi>{shown?.name ?? "Plain Text"}</bdi>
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
                  meta={named?.name}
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
                    meta={language === shown ? `${language.id}, current` : language.id}
                    onClick={() => {
                      setQuery(undefined);
                      chooseFileLanguage(path, language === named ? undefined : language);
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

const styles = create({
  picker: {
    width: "min(440px, 100%)",
    maxHeight: "min(400px, 100%)",
  },
});
