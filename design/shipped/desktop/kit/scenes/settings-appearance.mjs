import { button, IMPORTED, macWith, settingsPage } from "../samples/settings.mjs";

const appearance = settingsPage("appearance");
const at = (name) => `desktop-settings/${name}`;
const PAGE = at("Appearance settings page");
const FONT = at("Font menu");
const THEME = at("Code theme menu");
const KEY = "nyte:appearance:v1";
const kept = (rest) => ({ storage: { [KEY]: rest } });
const mode = (rest) => ({ preset: "custom", base: "#fafafa", accent: "#3782d2", contrast: 40, ...rest });
const custom = { palette: { light: mode({ base: "#f6f1ea" }), dark: mode({ base: "#1c1a18" }) } };

const box = (name) => (page) => page.getByRole("combobox", { name, exact: true });
/** A radio is drawn by the label around it. */
const radio = (group, name) => (page) => page.getByRole("radiogroup", { name: group }).locator("label").filter({ has: page.getByRole("radio", { name, exact: true }) });
/** A slider's track. Its input is drawn by nothing. */
const slider = (name) => (page) => page.locator("[data-settings-row]").filter({ has: page.getByRole("slider", { name, exact: true }) }).locator('[role="group"], [data-orientation="horizontal"]').first();
const size = (name) => (page) => page.getByRole("group").filter({ has: page.getByRole("textbox", { name, exact: true }) }).last();
const open = (name) => (page) => box(name)(page).click();
const tall = { height: 860 };

export default [
  appearance("settings-appearance", {
    surface: PAGE,
    actions: {
      "appearance.mode": (page) => page.getByRole("group", { name: "Mode" }),
      "appearance.dock-icon": box("Dock icon"),
      "appearance.preset": radio("Theme", "Nyte"),
      "appearance.preset-custom": radio("Theme", "Custom"),
      "appearance.accent": radio("Accent", "Purple"),
      "appearance.contrast": slider("Contrast"),
      "appearance.advanced": button("Advanced"),
      "appearance.ui-font": box("Interface font"),
      "appearance.ui-font-size": size("Interface font size"),
      "appearance.code-font": box("Code font"),
      "appearance.code-font-size": size("Code font size"),
      "appearance.code-theme": box("Code theme"),
      "appearance.code-theme-import": button("Import…"),
      "appearance.full-width-chat": (page) => page.getByRole("switch", { name: "Full-width chat" }),
    },
  }),
  appearance("settings-appearance-dark", { surface: PAGE, doc: "The preset thumbnails show each theme's dark version.", dark: true, actions: {} }),
  appearance("settings-appearance-custom", {
    surface: PAGE,
    ...tall,
    ...kept(custom),
    actions: {
      "appearance.custom-mode": (page) => page.getByRole("tablist", { name: "Custom theme mode" }),
      "appearance.custom-base": (page) => page.locator("label").filter({ has: page.getByLabel("Base color", { exact: true }) }),
      "appearance.custom-base-hex": (page) => page.getByRole("textbox", { name: "Base color hex" }),
      "appearance.custom-eyedropper": button("Pick Base Color From Screen"),
      "appearance.custom-accent": radio("Accent", "System"),
      "appearance.custom-accent-color": (page) => page.locator("label").filter({ has: page.getByLabel("Custom accent color") }),
      "appearance.custom-contrast": slider("Contrast"),
    },
  }),
  appearance("settings-appearance-custom-system", {
    surface: PAGE,
    ...tall,
    doc: "The base is toned down so the window stays glass.",
    ...kept({ palette: { light: mode({ base: "#d9b88f", accent: "system" }), dark: mode({ base: "#1c1a18" }) } }),
    actions: {},
  }),
  appearance("settings-appearance-custom-color", { surface: PAGE, ...tall, doc: "An accent outside the eight colors fills the last dot.", ...kept({ palette: { light: mode({ accent: "#0f7b6c" }), dark: mode({ base: "#1c1a18" }) } }), actions: {} }),
  appearance("settings-appearance-advanced", {
    surface: PAGE,
    ...tall,
    doc: "Open by itself once tint or transparency was changed. Hue shows no change while Tint is 0.",
    ...kept({ tint: { hue: 28, strength: 40 }, glass: 70 }),
    actions: { "appearance.advanced": button("Advanced"), "appearance.hue": slider("Hue"), "appearance.tint": slider("Tint"), "appearance.transparency": slider("Transparency") },
  }),
  appearance("settings-appearance-reduce-transparency", {
    surface: PAGE,
    ...tall,
    steps: async (page) => {
      const session = await page.context().newCDPSession(page);
      await session.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "reduce" }, { name: "prefers-reduced-motion", value: "reduce" }] });
      await button("Advanced")(page).click();
    },
    actions: {},
  }),
  appearance("settings-appearance-other-systems", {
    surface: PAGE,
    ...tall,
    doc: "Off macOS there is no Dock icon and no Transparency.",
    bridge: macWith({ platform: "win32" }),
    steps: (page) => button("Advanced")(page).click(),
    actions: {},
  }),
  appearance("settings-appearance-imported", {
    surface: PAGE,
    doc: "A chosen code theme recolors the whole window. With Remove shown, Import… runs past the card.",
    ...kept({ importedThemes: [IMPORTED], themes: { light: { source: "imported", name: IMPORTED.name }, dark: { source: "nyte" } } }),
    actions: { "appearance.code-theme-remove": button("Remove") },
  }),
  appearance("settings-appearance-dock-menu", { surface: PAGE, steps: open("Dock icon"), actions: { "appearance.dock-icon": box("Dock icon") } }),

  appearance("settings-font-menu", {
    surface: FONT,
    ...tall,
    steps: open("Interface font"),
    actions: { "font-menu.search": (page) => page.getByLabel("Search fonts"), "font-menu.pick": (page) => page.getByRole("option", { name: "System UI" }) },
  }),
  appearance("settings-font-menu-code", { surface: FONT, ...tall, steps: open("Code font"), actions: { "font-menu.pick": (page) => page.getByRole("option", { name: "JetBrains Mono" }) } }),
  appearance("settings-font-menu-search", {
    surface: FONT,
    ...tall,
    steps: async (page) => {
      await open("Interface font")(page);
      await page.getByLabel("Search fonts").fill("ne");
    },
    actions: { "font-menu.search": (page) => page.getByLabel("Search fonts"), "font-menu.search-clear": '[data-slot="select-search-clear"]' },
  }),
  appearance("settings-font-menu-no-match", {
    surface: FONT,
    ...tall,
    steps: async (page) => {
      await open("Interface font")(page);
      await page.getByLabel("Search fonts").fill("Papyrus");
    },
    actions: {},
  }),
  appearance("settings-font-menu-loading", { surface: FONT, ...tall, bridge: macWith({ listFonts: undefined }), steps: open("Interface font"), actions: {} }),
  appearance("settings-font-menu-built-in", { surface: FONT, ...tall, doc: "The Mac reported no installed fonts.", bridge: macWith({ listFonts: { sans: [], monospace: [] } }), steps: open("Interface font"), actions: {} }),
  appearance("settings-font-menu-capped", {
    surface: FONT,
    ...tall,
    doc: "The list stops at 30 fonts. Search reaches the rest.",
    bridge: macWith({ listFonts: { sans: Array.from({ length: 60 }, (_, index) => `Studio Sans ${String(index + 1)}`), monospace: [] } }),
    steps: open("Interface font"),
    actions: {},
  }),

  appearance("settings-code-theme-menu", {
    surface: THEME,
    ...tall,
    steps: open("Code theme"),
    actions: { "code-theme-menu.follow": (page) => page.getByRole("option", { name: "Same as Theme" }), "code-theme-menu.built-in": (page) => page.getByRole("option", { name: "GitHub Light" }) },
  }),
  appearance("settings-code-theme-menu-dark", {
    surface: THEME,
    ...tall,
    dark: true,
    steps: open("Code theme"),
    actions: { "code-theme-menu.follow": (page) => page.getByRole("option", { name: "Same as Theme" }), "code-theme-menu.built-in": (page) => page.getByRole("option", { name: "Dracula" }) },
  }),
  appearance("settings-code-theme-menu-imported", {
    surface: THEME,
    ...tall,
    ...kept({ importedThemes: [IMPORTED] }),
    steps: open("Code theme"),
    actions: { "code-theme-menu.imported": (page) => page.getByRole("option", { name: IMPORTED.name }) },
  }),
];
