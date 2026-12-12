import type { SettingsSetting } from "@nyte-ai/sdk/server";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { PluginSetting } from "./server-settings.tsx";

function render(setting: SettingsSetting): string {
  return renderToStaticMarkup(
    <PluginSetting setting={setting} disabled={false} onApply={() => undefined} />,
  );
}

test("a switch shows its value, or its default when the owner set none", () => {
  const unset = render({
    id: "agents.pause_on_sleep",
    title: "Pause agents while the Mac sleeps",
    type: "switch",
    default: true,
    source: "server",
  });
  const off = render({
    id: "notifications.done",
    title: "Done",
    type: "switch",
    default: true,
    value: false,
    set: true,
    source: "server",
  });

  expect(unset).toContain('role="switch"');
  expect(unset).toContain('aria-checked="true"');
  expect(off).toContain('aria-checked="false"');
});

test("numbers, text and secrets get a field with Save, and a saved secret Remove", () => {
  const days = render({
    id: "storage.snapshot_days",
    title: "Keep run snapshots for (days)",
    type: "integer",
    default: 30,
    min: 1,
    max: 3650,
    value: 14,
    source: "server",
  });
  const region = render({
    id: "web.region",
    title: "Region",
    type: "text",
    value: "eu",
    source: "web",
  });
  const key = render({
    id: "web.key",
    title: "Search key",
    type: "secret",
    set: true,
    source: "web",
  });

  expect(days).toContain('value="14"');
  expect(days).toContain(">Save<");
  expect(region).toContain('value="eu"');
  expect(key).toContain('type="password"');
  expect(key).toContain('placeholder="Saved"');
  expect(key).toContain(">Remove<");
  expect(
    render({ id: "web.key", title: "Search key", type: "secret", source: "web" }),
  ).not.toContain("Remove");
});

test("a choice shows the title of the value it has", () => {
  const html = render({
    id: "web.engine",
    title: "Search engine",
    type: "choice",
    choices: [
      { value: "brave", title: "Brave" },
      { value: "exa", title: "Exa" },
    ],
    default: "brave",
    value: "exa",
    source: "web",
  });

  expect(html).toContain('role="combobox"');
  expect(html).toContain('aria-label="Search engine"');
});
