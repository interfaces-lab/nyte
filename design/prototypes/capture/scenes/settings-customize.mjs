import { broken, button, CATALOG, confirm, dialogButton, inTurn, main, menuitem, prepared, settingsServer, SKILL_FILE, web } from "../samples/settings.mjs";

const at = (name) => `desktop-settings/${name}`;
const TOP = at("Customize");
const MCP_TAB = at("MCP servers tab");
const DIALOG = at("MCP server dialog");
const REMOVE = at("Remove MCP server confirmation");
const SKILLS = at("Skills tab");
const NEW = at("New Skill dialog");
const TRASH = at("Move skill to Trash confirmation");
const watch = (rest, call) => settingsServer({ watch: rest, ...(call === undefined ? {} : { call }) });

const tab = (name) => (page) => page.getByRole("tab", { name });
const field = (name) => (page) => page.getByRole("dialog").getByRole("textbox", { name, exact: true });
const search = (page) => page.getByRole("searchbox", { name: "Search Customize" });
const server = (name) => (page) => page.locator("[data-nyte-customize-surface]").getByRole("listitem").filter({ has: page.getByRole("switch", { name, exact: true }) });
const inServer = (name, label) => (page) => server(name)(page).getByRole("button", { name: new RegExp(`^${label}`, "u") });
const skill = (name) => (page) => page.locator("[data-nyte-customize-surface]").getByRole("listitem").filter({ hasText: name });
const choices = (name) => (page) => page.getByRole("dialog").getByRole("group", { name, exact: true });

const open = async (page) => {
  await page.getByRole("button", { name: "Customize", exact: true }).click();
  await page.locator("[data-nyte-customize-surface]").waitFor();
  await page.waitForTimeout(150);
  await page.mouse.move(1262, 560);
};
const openSkills = async (page) => {
  await open(page);
  await tab(/^Skills/u)(page).click();
  await page.mouse.move(1262, 560);
};
const then = (first, next) => async (page) => {
  await first(page);
  await next(page);
};
const addServer = then(open, (page) => button("Add Server")(page).click());
const edit = (name) =>
  then(open, async (page) => {
    await server(name)(page).hover();
    await inServer(name, "Edit")(page).click();
  });
const newSkill = then(openSkills, (page) => button("New Skill")(page).click());
const menuOn = (name) => then(openSkills, (page) => skill(name)(page).click({ button: "right" }));
const trash = then(menuOn("nyte-styles"), (page) => menuitem("Move to Trash…")(page).click());

export default [
  main("settings-customize", {
    surface: TOP,
    doc: "Replaces the chat panes. The count beside each tab follows the search.",
    steps: open,
    actions: {
      "customize.close": button("Close Customize"),
      "customize.tab-mcp": tab(/^MCP servers/u),
      "customize.tab-skills": tab(/^Skills/u),
      "customize.search": search,
      "customize.add-server": button("Add Server"),
    },
  }),
  main("settings-customize-skills", { surface: TOP, steps: openSkills, actions: { "customize.new-skill": button("New Skill"), "customize.tab-skills": tab(/^Skills/u) } }),
  main("settings-customize-editor", {
    surface: TOP,
    doc: "A skill open beside the page. Command+Option+B hides and shows it.",
    server: watch({ "documents.open": SKILL_FILE }),
    steps: then(openSkills, async (page) => {
      await skill("nyte-styles")(page).getByRole("button").first().click();
      await page.waitForTimeout(1200);
    }),
    actions: { "customize.toggle-workbench": null },
  }),

  main("settings-mcp", {
    surface: MCP_TAB,
    doc: "Edit shows on the row under the pointer, and always on a failed one.",
    steps: then(open, (page) => server("linear")(page).hover()),
    actions: {
      "mcp.sign-in": inServer("notion", "Sign In"),
      "mcp.edit": inServer("linear", "Edit"),
      "mcp.enabled": (page) => page.getByRole("switch", { name: "linear", exact: true }),
      "mcp.reconnect": inServer("postgres", "Reconnect"),
    },
  }),
  main("settings-mcp-signing-in", {
    surface: MCP_TAB,
    doc: "Cancel ends the sign-in at once, so its spinner is never seen.",
    server: watch({ "mcp.login": inTurn({ type: "open", url: "https://mcp.notion.com/authorize?client_id=sample" }, { type: "paste", message: "If the browser can't reach this machine, paste the URL it ended on" }) }),
    ...prepared(
      then(open, async (page) => {
        await inServer("notion", "Sign In")(page).click();
        await page.mouse.move(1262, 560);
      }),
    ),
    actions: { "mcp.cancel-sign-in": inServer("notion", "Cancel") },
  }),
  main("settings-mcp-reconnecting", {
    surface: MCP_TAB,
    steps: then(open, async (page) => {
      await inServer("postgres", "Reconnect")(page).click();
      await page.mouse.move(1262, 560);
    }),
    actions: {},
  }),
  main("settings-mcp-loading", { surface: MCP_TAB, server: watch({ "mcp.watch": undefined }), steps: open, actions: {} }),
  main("settings-mcp-error", { surface: MCP_TAB, ...prepared(open, { "mcp.watch": broken("mcp.json has a comma missing on line 8.") }), actions: { "mcp.retry": button("Try Again") } }),
  main("settings-mcp-empty", { surface: MCP_TAB, server: watch({ "mcp.watch": { servers: [] } }), steps: open, actions: {} }),
  main("settings-mcp-no-match", { surface: MCP_TAB, steps: then(open, (page) => search(page).fill("printer")), actions: {} }),

  main("settings-mcp-dialog", {
    surface: DIALOG,
    doc: "Add Server is off until the form is complete. Its tooltip gives the reason.",
    steps: then(addServer, (page) => button("Add Variable")(page).click()),
    actions: {
      "mcp-dialog.name": field("Name"),
      "mcp-dialog.transport": choices("Runs as"),
      "mcp-dialog.command": field("Command"),
      "mcp-dialog.env-name": field("Variable 1 name"),
      "mcp-dialog.env-value": field("Variable 1 value"),
      "mcp-dialog.env-remove": dialogButton("Remove variable 1"),
      "mcp-dialog.env-add": dialogButton("Add Variable"),
      "mcp-dialog.tools": choices("Tools"),
      "mcp-dialog.cancel": dialogButton("Cancel"),
      "mcp-dialog.save": dialogButton("Add Server"),
    },
  }),
  main("settings-mcp-dialog-url", {
    surface: DIALOG,
    steps: then(addServer, async (page) => {
      await dialogButton("URL")(page).click();
      await field("Name")(page).fill("figma-files");
      await field("URL")(page).fill("https://mcp.figma.com/mcp");
      await dialogButton("Add Header")(page).click();
    }),
    actions: {
      "mcp-dialog.url": field("URL"),
      "mcp-dialog.header-name": field("Header 1 name"),
      "mcp-dialog.header-value": field("Header 1 value"),
      "mcp-dialog.header-remove": dialogButton("Remove header 1"),
      "mcp-dialog.header-add": dialogButton("Add Header"),
      "mcp-dialog.save": dialogButton("Add Server"),
    },
  }),
  main("settings-mcp-dialog-edit", { surface: DIALOG, steps: edit("sentry"), actions: { "mcp-dialog.remove": dialogButton("Remove…"), "mcp-dialog.save": dialogButton("Save") } }),
  main("settings-mcp-dialog-saving", { surface: DIALOG, steps: then(edit("sentry"), (page) => dialogButton("Save")(page).click()), actions: {} }),
  main("settings-mcp-dialog-failed", {
    surface: DIALOG,
    server: watch({}, { "mcp.add": { error: "mcp.json couldn't be written." } }),
    steps: then(edit("sentry"), (page) => dialogButton("Save")(page).click()),
    actions: {},
  }),

  main("settings-mcp-remove", {
    surface: REMOVE,
    steps: then(edit("sentry"), (page) => dialogButton("Remove…")(page).click()),
    actions: { "mcp-remove.confirm": confirm("Remove"), "mcp-remove.cancel": confirm("Cancel") },
  }),
  main("settings-mcp-remove-pending", {
    surface: REMOVE,
    steps: then(edit("sentry"), async (page) => {
      await dialogButton("Remove…")(page).click();
      await confirm("Remove")(page).click();
    }),
    actions: {},
  }),
  main("settings-mcp-remove-failed", {
    surface: REMOVE,
    doc: "The error shows in the dialog behind this one.",
    server: watch({}, { "mcp.remove": { error: "mcp.json couldn't be written." } }),
    steps: then(edit("sentry"), async (page) => {
      await dialogButton("Remove…")(page).click();
      await confirm("Remove")(page).click();
    }),
    actions: {},
  }),

  main("settings-skills", {
    surface: SKILLS,
    doc: "Open SKILL.md shows on the row under the pointer.",
    steps: then(openSkills, (page) => skill("nyte-styles")(page).hover()),
    actions: {
      "skills.open": skill("nyte-styles"),
      "skills.menu": skill("cli-design"),
      "skills.reveal-group": (page) => page.getByRole("button", { name: /^Reveal in Finder/u }),
    },
  }),
  main("settings-skills-untrusted", { surface: SKILLS, doc: "After Not Now in the Trust Folder dialog.", server: watch({ "catalog.watch": { ...CATALOG, trusted: false } }), steps: then((page) => button("Not Now")(page).click(), openSkills), actions: { "skills.trust": button("Trust Folder") } }),
  main("settings-skills-loading", { surface: SKILLS, server: watch({ "catalog.watch": undefined }), steps: openSkills, actions: {} }),
  main("settings-skills-error", { surface: SKILLS, ...prepared(openSkills, { "catalog.watch": broken("The skills folder couldn't be read.") }), actions: { "skills.retry": button("Try Again") } }),
  main("settings-skills-empty", { surface: SKILLS, server: watch({ "catalog.watch": { ...CATALOG, skills: [] } }), steps: openSkills, actions: {} }),
  main("settings-skills-no-match", { surface: SKILLS, steps: then(openSkills, (page) => search(page).fill("printer")), actions: {} }),
  main("settings-skills-web", { surface: SKILLS, doc: "In a browser there is no Finder to reveal in.", bridge: web, steps: openSkills, actions: {} }),

  main("settings-skill-menu", {
    surface: at("Skill context menu"),
    steps: menuOn("nyte-styles"),
    actions: {
      "skill-menu.open": menuitem("Open in Editor"),
      "skill-menu.reveal": menuitem("Reveal in Finder"),
      "skill-menu.copy-path": menuitem("Copy Path"),
      "skill-menu.trash": menuitem("Move to Trash…"),
    },
  }),
  main("settings-skill-menu-web", { surface: at("Skill context menu"), bridge: web, steps: menuOn("nyte-styles"), actions: {} }),

  main("settings-skill-trash", { surface: TRASH, steps: trash, actions: { "skill-trash.confirm": confirm("Move to Trash"), "skill-trash.cancel": confirm("Cancel") } }),
  main("settings-skill-trash-pending", { surface: TRASH, steps: then(trash, (page) => confirm("Move to Trash")(page).click()), actions: {} }),

  main("settings-new-skill", {
    surface: NEW,
    steps: newSkill,
    actions: {
      "new-skill.name": field("Name"),
      "new-skill.description": field("When to use it"),
      "new-skill.place": choices("Save in"),
      "new-skill.cancel": dialogButton("Cancel"),
      "new-skill.create": dialogButton("Create and Open"),
    },
  }),
  main("settings-new-skill-invalid", { surface: NEW, steps: then(newSkill, (page) => field("Name")(page).fill("Release Notes")), actions: { "new-skill.name": field("Name") } }),
  main("settings-new-skill-one-place", { surface: NEW, doc: "With no home folder known, there is one place to save.", server: watch({ "catalog.watch": { ...CATALOG, home: undefined } }), steps: newSkill, actions: {} }),
  main("settings-new-skill-creating", {
    surface: NEW,
    steps: then(newSkill, async (page) => {
      await field("Name")(page).fill("changelog");
      await field("When to use it")(page).fill("Add an entry to the changelog for a merged change.");
      await dialogButton("Create and Open")(page).click();
    }),
    actions: {},
  }),
  main("settings-new-skill-failed", {
    surface: NEW,
    doc: "A name that is taken reads “There's already a skill named {name} there.” in the same place.",
    server: watch({}, { "files.write": { error: "The folder is read-only." } }),
    steps: then(newSkill, async (page) => {
      await field("Name")(page).fill("nyte-styles");
      await dialogButton("Create and Open")(page).click();
    }),
    actions: {},
  }),
];
