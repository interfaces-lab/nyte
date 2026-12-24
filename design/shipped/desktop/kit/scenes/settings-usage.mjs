import { answer, ANTHROPIC, button, CODEX, settingsPage, settingsServer, usage, VIEW } from "../samples/settings.mjs";

const page = settingsPage("usage");
const SURFACE = "desktop-settings/Usage settings page";
const usagePage = (name, rest) => page(`settings-usage${name}`, { surface: SURFACE, ...rest });
const whole = { height: 1260 };
const reads = (value, models) => settingsServer({ call: { "usage.list": value }, ...(models === undefined ? {} : { watch: { "models.watch": models } }) });
const without = (provider, keys) => Object.fromEntries(Object.entries(provider).filter(([key]) => !keys.includes(key)));
const noPrices = { ...VIEW, providers: VIEW.providers.map((one) => ({ ...one, models: one.models.map((model) => without(model, ["cost"])) })) };
const limits = (...providers) => ({ ...VIEW, providers });
const ofGroup = (group) => (page) => page.getByRole("tablist", { name: group, exact: true }).or(page.getByRole("group", { name: group, exact: true })).or(page.getByRole("radiogroup", { name: group, exact: true })).first();
const pick = (group, name) => (page) => ofGroup(group)(page).getByText(name, { exact: true });
const chart = (name) => (page) => page.locator('[aria-roledescription="chart"]').and(page.getByRole("group", { name }));
const topModel = (page) => page.getByRole("list", { name: "Top models" }).getByRole("button").first();
const modelRow = (page) => page.getByRole("region", { name: "Per model" }).getByRole("listitem").getByRole("button").first();
const over = async (page, find, x) => {
  const box = await find(page).boundingBox();
  await page.mouse.move(box.x + box.width * x - 4, box.y + box.height * 0.7);
  await page.mouse.move(box.x + box.width * x, box.y + box.height * 0.7);
  await page.waitForTimeout(250);
};
const away = (page) => page.mouse.move(500, 25);

export default [
  usagePage("", {
    ...whole,
    doc: "Taller than the window opens, so every section shows. Arrow keys read both charts once they have focus. A plan name can break mid word.",
    actions: {
      "usage.range": ofGroup("Usage range"),
      "usage.spend-hover": chart(/^Running total over/u),
      "usage.spend-keys": null,
      "usage.limits-refresh": button("Refresh Plan Limits"),
      "usage.limit-reset": (page) => page.getByText("2h 4m", { exact: true }),
      "usage.measure": ofGroup("Measure"),
      "usage.grain": ofGroup("Grain"),
      "usage.chart-hover": chart(/^Spend per day by model/u),
      "usage.chart-keys": null,
      "usage.top-model": topModel,
      "usage.detail": ofGroup("Per model"),
      "usage.model-row": modelRow,
      "usage.split": ofGroup("Split by"),
    },
  }),
  usagePage("-loading", { server: settingsServer({ call: { "usage.list": undefined }, watch: { "models.watch": undefined } }), actions: {} }),
  usagePage("-error", { server: reads({ error: "The usage file couldn't be read." }), actions: { "usage.refresh": button("Refresh Usage") } }),
  usagePage("-stale", {
    doc: "The last good read stays, dimmed, when a new range can't be read.",
    steps: async (page) => {
      await answer(page, "call", "usage.list", { error: "The host stopped answering." });
      await pick("Usage range", "7 days")(page).click();
      await away(page);
    },
    actions: { "usage.refresh": button("Refresh Usage") },
  }),
  usagePage("-refreshing", {
    doc: "The old figures dim while the new range is read.",
    steps: async (page) => {
      await answer(page, "call", "usage.list", undefined);
      await pick("Usage range", "90 days")(page).click();
      await away(page);
    },
    actions: { "usage.range": ofGroup("Usage range") },
  }),
  usagePage("-empty", { server: reads({ entries: [], chats: [] }, limits()), actions: { "usage.refresh": button("Refresh Usage") } }),
  usagePage("-empty-range", { server: reads({ entries: [], chats: [], first: "2025-09-12" }), actions: { "usage.show-all-time": button("Show All Time") } }),
  usagePage("-unpriced", {
    ...whole,
    doc: "No model has a price, so Measure is hidden and every figure is in tokens.",
    server: reads(usage({ priced: false }), noPrices),
    steps: async (page) => {
      await pick("Per model", "Token Rate")(page).click();
      await away(page);
    },
    actions: { "usage.detail": ofGroup("Per model") },
  }),
  usagePage("-tokens", {
    ...whole,
    steps: async (page) => {
      await pick("Measure", "Tokens")(page).click();
      await pick("Grain", "Weekly")(page).click();
      await away(page);
    },
    actions: { "usage.measure": ofGroup("Measure"), "usage.grain": ofGroup("Grain") },
  }),
  usagePage("-all-time", {
    ...whole,
    doc: "Weekly by itself past 120 days, with no change figure.",
    storage: { "nyte:usage-range:v1": "all" },
    server: reads(usage({ days: 170 })),
    actions: { "usage.range": ofGroup("Usage range") },
  }),
  usagePage("-pinned", {
    ...whole,
    doc: "The pinned model stays lit in every chart and table until Clear Focus.",
    steps: async (page) => {
      await topModel(page).click();
      await away(page);
    },
    actions: { "usage.clear-focus": button("Clear Focus"), "usage.top-model": topModel },
  }),
  usagePage("-spend-pointed", { steps: (page) => over(page, chart(/^Running total over/u), 0.4), actions: { "usage.spend-hover": chart(/^Running total over/u) } }),
  usagePage("-chart-pointed", {
    ...whole,
    steps: (page) => over(page, chart(/^Spend per day by model/u), 0.62),
    actions: { "usage.chart-hover": chart(/^Spend per day by model/u) },
  }),
  usagePage("-reset-pointed", {
    steps: async (page) => {
      await page.getByText("2h 4m", { exact: true }).hover();
      await page.waitForTimeout(900);
    },
    actions: { "usage.limit-reset": (page) => page.getByText("2h 4m", { exact: true }) },
  }),
  usagePage("-token-rate", {
    ...whole,
    steps: async (page) => {
      await pick("Per model", "Token Rate")(page).click();
      await modelRow(page).hover();
      await page.waitForTimeout(900);
    },
    actions: { "usage.model-row": modelRow },
  }),
  usagePage("-cache", {
    ...whole,
    doc: "A model that reads under half its prompt from cache is marked Low.",
    steps: async (page) => {
      await pick("Per model", "Cache")(page).click();
      await away(page);
    },
    actions: { "usage.detail": ofGroup("Per model") },
  }),
  usagePage("-chats", {
    height: 1420,
    steps: async (page) => {
      await pick("Split by", "Chats")(page).click();
      await away(page);
    },
    actions: { "usage.split": ofGroup("Split by"), "usage.show-all": button("Show All 8") },
  }),
  usagePage("-chats-all", {
    height: 1520,
    storage: { "nyte:usage-split:v1": "chats" },
    steps: async (page) => {
      await button("Show All 8")(page).click();
      await away(page);
    },
    actions: { "usage.show-all": button("Show Fewer") },
  }),
  usagePage("-no-limits", { server: reads(usage(), limits(without(ANTHROPIC, ["limits"]))), actions: {} }),
  usagePage("-limits-empty", { doc: "A plan that reports no windows.", server: reads(usage(), limits(ANTHROPIC, { ...CODEX, limits: { plan: "Pro", windows: [], observed_at: 0 } })), actions: {} }),
];
