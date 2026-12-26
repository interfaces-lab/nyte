import { create, props } from "@stylexjs/stylex";
import { createFileTreeIconResolver, getBuiltInSpriteSheet } from "@pierre/trees";
import type { ReactElement } from "react";
import { GLYPHS } from "./glyphs/selected.generated.ts";
import { glyph } from "./styles/schema.stylex.ts";
import { role } from "./styles/vars.stylex.ts";
import { surfaceTheme } from "./surface-theme.ts";

type FileIconTone =
  | "gray"
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "cyan"
  | "blue"
  | "purple"
  | "magenta";

const GLYPH_SIZE = "1em";

const resolver = createFileTreeIconResolver("complete");

const spriteMarkup = { __html: getBuiltInSpriteSheet("complete") };

const FOLDER_SYMBOL = "nyte-file-icon-folder";

const FolderGlyph = GLYPHS.folder;

const styles = create({
  root: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: glyph.md,
    height: glyph.md,
    flexShrink: 0,
    fontSize: 14,
    lineHeight: 1,
    color: role.contentAccent,
  },
  folder: {
    display: "inline-flex",
    flexShrink: 0,
    width: glyph.xs,
    height: glyph.xs,
  },
  sprite: {
    position: "absolute",
    width: 0,
    height: 0,
    overflow: "clip",
    pointerEvents: "none",
  },
});

const TONE_THEME = {
  gray: surfaceTheme.gray,
  red: surfaceTheme.red,
  orange: surfaceTheme.orange,
  yellow: surfaceTheme.yellow,
  green: surfaceTheme.green,
  cyan: surfaceTheme.teal,
  blue: surfaceTheme.blue,
  purple: surfaceTheme.purple,
  magenta: surfaceTheme.pink,
};

const TOKEN_TONE = new Map<string, FileIconTone>(
  Object.entries({
    astro: "purple",
    babel: "yellow",
    bash: "green",
    biome: "blue",
    bootstrap: "purple",
    browserslist: "yellow",
    bun: "magenta",
    c: "blue",
    claude: "orange",
    cpp: "blue",
    csharp: "purple",
    css: "purple",
    database: "purple",
    docker: "blue",
    drizzle: "green",
    elixir: "purple",
    eslint: "purple",
    git: "orange",
    go: "cyan",
    graphql: "magenta",
    html: "orange",
    image: "magenta",
    javascript: "yellow",
    "javascript-test": "red",
    json: "orange",
    kotlin: "magenta",
    markdown: "green",
    mcp: "cyan",
    mise: "purple",
    npm: "red",
    nuxt: "green",
    objc: "orange",
    oxc: "cyan",
    pnpm: "orange",
    postcss: "red",
    prettier: "cyan",
    prisma: "cyan",
    "prisma-legacy": "purple",
    python: "blue",
    react: "cyan",
    rolldown: "orange",
    ruby: "red",
    rust: "orange",
    sass: "magenta",
    svelte: "red",
    svg: "orange",
    svgo: "green",
    swift: "orange",
    table: "cyan",
    tailwind: "cyan",
    terraform: "purple",
    typescript: "blue",
    "typescript-test": "red",
    vite: "purple",
    vitest: "green",
    vscode: "blue",
    vue: "green",
    wasm: "purple",
    webpack: "blue",
    yml: "red",
    zig: "orange",
    zip: "orange",
  }),
);

interface ResolvedIcon {
  readonly name: string;
  readonly viewBox: string;
  readonly className: string;
}

function resolveFileIcon(path: string): ResolvedIcon {
  const icon = resolver.resolveIcon("file-tree-icon-file", path.replaceAll("\\", "/"));
  const tone = TOKEN_TONE.get(icon.token ?? "") ?? "gray";

  return {
    name: icon.name,
    viewBox: icon.viewBox ?? `0 0 ${String(icon.width ?? 16)} ${String(icon.height ?? 16)}`,
    className: props(TONE_THEME[tone], styles.root).className ?? "",
  };
}

/** It draws from `FileTypeIconSprite`, which has to be on the page. */
export function FileTypeIcon({ path }: { readonly path: string }): ReactElement {
  const icon = resolveFileIcon(path);

  return (
    <span aria-hidden="true" className={icon.className}>
      <svg
        data-icon-name={icon.name}
        viewBox={icon.viewBox}
        width={GLYPH_SIZE}
        height={GLYPH_SIZE}
        focusable="false"
      >
        <use href={`#${icon.name}`} />
      </svg>
    </span>
  );
}

/** Like the component, it draws from `FileTypeIconSprite`. */
export function fileTypeIconHtml(path: string): string {
  const icon = resolveFileIcon(path);

  return `<span aria-hidden="true" class="${icon.className}"><svg data-icon-name="${icon.name}" viewBox="${icon.viewBox}" width="${GLYPH_SIZE}" height="${GLYPH_SIZE}" focusable="false"><use href="#${icon.name}"></use></svg></span>`;
}

const folderClass = props(styles.folder).className ?? "";

/** The folder glyph as markup, drawn from `FileTypeIconSprite`. */
export function folderIconHtml(): string {
  return `<span aria-hidden="true" class="${folderClass}"><svg width="100%" height="100%" focusable="false"><use href="#${FOLDER_SYMBOL}"></use></svg></span>`;
}

/** Render it once, near the root of the page. */
export function FileTypeIconSprite(): ReactElement {
  return (
    <span aria-hidden="true" {...props(styles.sprite)}>
      <span dangerouslySetInnerHTML={spriteMarkup} />
      <svg>
        <symbol id={FOLDER_SYMBOL} viewBox="0 0 24 24">
          <FolderGlyph size="100%" />
        </symbol>
      </svg>
    </span>
  );
}
