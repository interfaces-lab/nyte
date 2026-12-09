export interface LayerEntry {
  readonly source: string;
  readonly layers: readonly (readonly string[])[];
  readonly surfaces: ReadonlySet<string>;
  readonly typeReach: ReadonlyMap<string, string>;
  readonly unplaced: ReadonlySet<string>;
}

export const LAYER_TEST_FILES = /\.(?:test|browser-test)\.tsx?$|\.fixtures?\.ts$|\/fixtures\//;

export const LAYER_ENTRIES: readonly LayerEntry[] = [
  {
    source: "apps/app/src",
    layers: [
      ["contract"],
      ["lib"],
      ["data"],
      ["chats"],
      ["light"],
      ["references"],
      ["theme"],
      ["components"],
      ["account"],
      ["images"],
      ["panes"],
      ["drafts"],
      ["preferences"],
      ["diff"],
      ["markdown"],
      ["tabs"],
      ["settings-sections"],
      ["models"],
      ["settings-rows"],
      ["environments"],
      ["workbench"],
      ["sidebar"],
      ["browser"],
      ["editor"],
      ["changes"],
      ["terminal"],
      ["commands"],
      ["window"],
      ["canvas"],
      ["chat"],
      ["projects"],
      ["chat-list"],
      ["settings"],
      ["customize"],
      ["studio"],
      ["shell"],
      ["app.tsx"],
      ["boot"],
      ["index.ts"],
      ["web"],
    ],
    surfaces: new Set([
      "browser",
      "editor",
      "changes",
      "terminal",
      "canvas",
      "chat",
      "projects",
      "chat-list",
      "settings",
      "customize",
      "studio",
    ]),
    typeReach: new Map([
      [
        "lib/deferred-entries.ts",
        "The deferred-chunk manifest names each entry's runtime type; the entries load later by URL.",
      ],
    ]),
    unplaced: new Set(["vite-env.d.ts"]),
  },
];
