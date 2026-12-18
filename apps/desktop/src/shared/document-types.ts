/** A type macOS has no declaration for: the extensions Nyte gives it, and what it is a kind of. */
export interface ImportedType {
  readonly identifier: string;
  readonly description: string;
  readonly conformsTo: readonly string[];
  readonly extensions: readonly string[];
}

const SOURCE = ["public.source-code"] as const;

const TEXT = ["public.plain-text"] as const;

/** Types macOS declares itself. */
export const SYSTEM_CODE_TYPES: readonly string[] = [
  "public.source-code",
  "public.plain-text",
  "public.json",
  "public.xml",
  "public.yaml",
  "net.daringfireball.markdown",
  "public.css",
  "public.shell-script",
  "public.bash-script",
  "public.zsh-script",
  "public.python-script",
  "public.ruby-script",
  "public.perl-script",
  "public.php-script",
  "public.c-source",
  "public.c-header",
  "public.c-plus-plus-source",
  "public.c-plus-plus-header",
  "public.objective-c-source",
  "public.objective-c-plus-plus-source",
  "public.swift-source",
  "public.make-source",
  "public.assembly-source",
  "com.sun.java-source",
  "com.netscape.javascript-source",
];

/**
 * Types Nyte imports. `.ts` stays out of reach: macOS declares it as an MPEG-2 transport stream,
 * which wins over any import, and claiming that type would open videos in Nyte. `.mts` is the
 * AVCHD video type for the same reason.
 */
export const IMPORTED_CODE_TYPES: readonly ImportedType[] = [
  {
    identifier: "com.microsoft.typescript",
    description: "TypeScript source",
    conformsTo: SOURCE,
    extensions: ["ts", "tsx", "cts"],
  },
  {
    identifier: "org.reactjs.jsx",
    description: "JSX source",
    conformsTo: ["com.netscape.javascript-source"],
    extensions: ["jsx"],
  },
  {
    identifier: "org.nodejs.commonjs",
    description: "CommonJS source",
    conformsTo: ["com.netscape.javascript-source"],
    extensions: ["cjs"],
  },
  { identifier: "org.golang.go", description: "Go source", conformsTo: SOURCE, extensions: ["go"] },
  {
    identifier: "org.rust-lang.rust",
    description: "Rust source",
    conformsTo: SOURCE,
    extensions: ["rs"],
  },
  {
    identifier: "org.kotlinlang.kotlin",
    description: "Kotlin source",
    conformsTo: SOURCE,
    extensions: ["kt", "kts"],
  },
  {
    identifier: "org.scala-lang.scala",
    description: "Scala source",
    conformsTo: SOURCE,
    extensions: ["scala", "sc"],
  },
  {
    identifier: "com.microsoft.csharp",
    description: "C# source",
    conformsTo: SOURCE,
    extensions: ["cs", "csx"],
  },
  {
    identifier: "org.vuejs.vue",
    description: "Vue component",
    conformsTo: SOURCE,
    extensions: ["vue"],
  },
  {
    identifier: "dev.svelte",
    description: "Svelte component",
    conformsTo: SOURCE,
    extensions: ["svelte"],
  },
  {
    identifier: "build.astro",
    description: "Astro component",
    conformsTo: SOURCE,
    extensions: ["astro"],
  },
  {
    identifier: "org.sass-lang.scss",
    description: "SCSS style sheet",
    conformsTo: SOURCE,
    extensions: ["scss", "sass"],
  },
  {
    identifier: "org.lesscss.less",
    description: "Less style sheet",
    conformsTo: SOURCE,
    extensions: ["less"],
  },
  {
    identifier: "org.graphql.graphql",
    description: "GraphQL document",
    conformsTo: SOURCE,
    extensions: ["graphql", "gql"],
  },
  {
    identifier: "org.ziglang.zig",
    description: "Zig source",
    conformsTo: SOURCE,
    extensions: ["zig"],
  },
  {
    identifier: "org.dartlang.dart",
    description: "Dart source",
    conformsTo: SOURCE,
    extensions: ["dart"],
  },
  {
    identifier: "org.elixir-lang.elixir",
    description: "Elixir source",
    conformsTo: SOURCE,
    extensions: ["ex", "exs"],
  },
  {
    identifier: "org.haskell.haskell",
    description: "Haskell source",
    conformsTo: SOURCE,
    extensions: ["hs"],
  },
  {
    identifier: "org.lua.lua",
    description: "Lua source",
    conformsTo: SOURCE,
    extensions: ["lua"],
  },
  {
    identifier: "org.nixos.nix",
    description: "Nix expression",
    conformsTo: SOURCE,
    extensions: ["nix"],
  },
  {
    identifier: "com.hashicorp.hcl",
    description: "HCL configuration",
    conformsTo: SOURCE,
    extensions: ["tf", "tfvars", "hcl"],
  },
  {
    identifier: "public.toml",
    description: "TOML document",
    conformsTo: TEXT,
    extensions: ["toml"],
  },
  {
    identifier: "com.microsoft.jsonc",
    description: "JSON with comments",
    conformsTo: TEXT,
    extensions: ["jsonc", "json5"],
  },
  {
    identifier: "org.mdxjs.mdx",
    description: "MDX document",
    conformsTo: TEXT,
    extensions: ["mdx"],
  },
];

/**
 * Every code and text type Nyte claims when the owner makes it the default app. Info.plist
 * declares each, through `electron-builder.config.ts`, and `src/main/default-app.ts` claims them.
 */
export const CODE_CONTENT_TYPES: readonly string[] = [
  ...SYSTEM_CODE_TYPES,
  ...IMPORTED_CODE_TYPES.map((type) => type.identifier),
];
