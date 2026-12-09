import { deepEqual, equal, match } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const oxlintBin = fileURLToPath(
  new URL("../../../node_modules/oxlint/bin/oxlint", import.meta.url),
);
const pluginPath = fileURLToPath(new URL("./index.ts", import.meta.url));
const rule = "nyte-code/no-cross-surface-imports";

const files = {
  "settings/agent.tsx": `import { ModelPicker } from "../chat/composer/model-picker.tsx";
import type { Option } from "../chat/composer/model-picker-state.ts";
export { rows } from "../chat-list/lists.tsx";
export * from "../studio/board.tsx";
const later = await import("../editor/file-editor.tsx");
import { Row } from "../settings-rows/rows.tsx";
import { useChats } from "../chats/index.ts";
import { styles } from "./settings.stylex.ts";
import { Button } from "@nyte-ai/ui/button";`,
  "settings/previews/window.tsx": `import { UserMessageView } from "../../chat/transcript/turn-view.tsx";
import { fixture } from "../fixtures.tsx";`,
  "chat/composer/composer.tsx": `import { draft } from "./draft.ts";
import { send } from "../transcript/send.ts";
import { Card } from "../../components/card.tsx";
import { store } from "../../data/store.ts";`,
  "shell/app-shell.tsx": `import { Chat } from "../chat/chat-pane-view.tsx";
import { Settings } from "../settings/settings.tsx";`,
  "components/card.tsx": `import { Chat } from "../chat/chat-pane-view.tsx";`,
  "app.tsx": `import { Studio } from "./studio/board.tsx";`,
  "settings/agent.test.tsx": `import { ModelPicker } from "../chat/composer/model-picker.tsx";`,
  "settings/outside.tsx": `import { thing } from "../../../other/src/chat/thing.ts";`,
};

await test("no-cross-surface-imports reports imports between surfaces and only those", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nyte-cross-surface-"));

  try {
    const source = join(directory, "apps/app/src");

    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(source, path)), { recursive: true });
      await writeFile(join(source, path), text);
    }

    const config = join(directory, "oxlintrc.json");

    await writeFile(
      config,
      JSON.stringify({
        categories: { correctness: "off" },
        jsPlugins: [pluginPath],
        rules: { [rule]: "error" },
      }),
    );

    const result = spawnSync(
      process.execPath,
      [
        oxlintBin,
        "--config",
        config,
        "-f",
        "json",
        ...Object.keys(files).map((path) => join(source, path)),
      ],
      { encoding: "utf8" },
    );

    equal(result.error, undefined);

    const diagnostics = JSON.parse(result.stdout).diagnostics;
    const reported = (path) =>
      diagnostics
        .filter((diagnostic) => diagnostic.filename === join(source, path))
        .map((diagnostic) => diagnostic.labels[0]?.span.line ?? 0)
        .toSorted((left, right) => left - right);

    deepEqual(reported("settings/agent.tsx"), [1, 2, 3, 4, 5]);
    deepEqual(reported("settings/previews/window.tsx"), [1]);

    for (const path of [
      "chat/composer/composer.tsx",
      "shell/app-shell.tsx",
      "components/card.tsx",
      "app.tsx",
      "settings/agent.test.tsx",
      "settings/outside.tsx",
    ]) {
      deepEqual(reported(path), [], path);
    }

    const message = diagnostics.find(
      (diagnostic) => diagnostic.filename === join(source, "settings/previews/window.tsx"),
    )?.message;

    match(
      message ?? "",
      /^settings\/ imports chat\/transcript\/turn-view\.tsx from the chat surface\. .*components\/ for UI.*shell\/ pass it in/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
