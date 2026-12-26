import { codeThemes } from "@nyte-ai/ui/code-themes";
import { createHighlighter } from "@nyte-ai/ui/highlights/core";
import type { ThemedToken } from "@nyte-ai/ui/highlights/core";
import { tsx } from "@nyte-ai/ui/highlights/langs/tsx";
import { readFile } from "node:fs/promises";
import type { Plugin } from "vite";

const QUERY = "?example";

const escapes: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };

function escapeHtml(text: string) {
  return text.replaceAll(/[&<>]/g, (char) => escapes[char] ?? char);
}

function tokenHtml(token: ThemedToken) {
  const style = Object.entries(token.htmlStyle ?? (token.color ? { color: token.color } : {}))
    .map(([property, value]) => `${property}:${value}`)
    .join(";");

  return style
    ? `<span style="${escapeHtml(style)}">${escapeHtml(token.content)}</span>`
    : escapeHtml(token.content);
}

export function exampleSource(): Plugin {
  let highlighterPromise: ReturnType<typeof createHighlighter> | undefined;

  const getHighlighter = () => {
    highlighterPromise ??= createHighlighter({
      langs: [tsx],
      themes: [codeThemes.light, codeThemes.dark],
    });
    return highlighterPromise;
  };

  return {
    name: "nyte:example-source",
    enforce: "pre",
    async load(id) {
      if (!id.endsWith(QUERY)) return null;

      const file = id.slice(0, -QUERY.length);
      this.addWatchFile(file);
      const code = (await readFile(file, "utf8")).trimEnd();

      const { tokens } = (await getHighlighter()).codeToTokens(code, {
        lang: "tsx",
        themes: codeThemes,
        defaultColor: "light-dark()",
      });
      const html = tokens
        .map((line) => `<span class="line">${line.map(tokenHtml).join("")}</span>`)
        .join("\n");

      return `export default ${JSON.stringify({ code, html })};`;
    },
  };
}
