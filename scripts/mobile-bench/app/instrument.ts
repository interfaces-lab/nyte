import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Insert = readonly [file: string, anchor: string, replacement: string];

const NATIVE = "modules/nyte-tailscale/ios";

const INSERTS: readonly Insert[] = [
  [
    `${NATIVE}/NyteTailscaleModule.swift`,
    `    Events("onStatus", "onReturn")\n`,
    `    Events("onStatus", "onReturn")
    Function("benchSetting") { (name: String) in Timeline.setting(name) }
    Function("benchMark") { (name: String) in Timeline.mark(name) }
    Function("benchDrew") { (name: String) in Timeline.drew(name) }
`,
  ],
  [
    `${NATIVE}/NyteTailscaleModule.swift`,
    `    sendEvent("onStatus", status.payload)\n`,
    `    if case .running = status { Timeline.mark("node") }
    sendEvent("onStatus", status.payload)
`,
  ],
  [
    `${NATIVE}/TailnetNode.swift`,
    `      controlURL: controlURL\n`,
    `      controlURL: Timeline.setting("CONTROL").isEmpty ? controlURL : Timeline.setting("CONTROL")\n`,
  ],
  [
    `${NATIVE}/TailnetWebSocket.swift`,
    `    task.resume()\n`,
    `    if inflater != nil { Timeline.mark("dial") }\n    task.resume()\n`,
  ],
  [
    `${NATIVE}/TailnetWebSocket.swift`,
    `      self.opened = true\n`,
    `      self.opened = true\n      if self.inflater != nil { Timeline.mark("socket") }\n`,
  ],
  [
    "app.config.ts",
    `      variantName === "preview"\n`,
    `      variantName === "preview" ? { enabled: false } : variantName === "development"\n`,
  ],
  [
    "app.config.ts",
    `  return variant === "development"\n    ? { ...base`,
    `  return variant !== "production"\n    ? { ...base`,
  ],
  [
    "src/computers/host-context.tsx",
    `import { AppState } from "react-native";\n`,
    `import { AppState } from "react-native";\nimport { stored } from "../bench/bench.ts";\n`,
  ],
  ["src/computers/host-context.tsx", `getItem("nyte.host")`, `stored ?? getItem("nyte.host")`],
  [
    "src/app/_layout.tsx",
    `import { useState } from "react";\n`,
    `import { markStep, useDrew } from "../bench/bench.ts";\nimport { useState } from "react";\n`,
  ],
  [
    "src/app/_layout.tsx",
    `  useAppliedAppearance();\n`,
    `  useAppliedAppearance();\n  useDrew("first", true);\n`,
  ],
  [
    "src/app/_layout.tsx",
    `focusManager.setEventListener(`,
    `markStep("js");\n\nfocusManager.setEventListener(`,
  ],
  [
    "src/inbox/server-feeds.tsx",
    `import type { ReactNode } from "react";\n`,
    `import type { ReactNode } from "react";\nimport { useDrew } from "../bench/bench.ts";\n`,
  ],
  [
    "src/inbox/server-feeds.tsx",
    `  const activity = useActivityFeed(connection);\n`,
    `  useDrew("inboxSaved", kept !== undefined && chats.status !== "ready");
  useDrew("inboxFresh", chats.status === "ready");
  const activity = useActivityFeed(connection);
`,
  ],
  [
    "src/inbox/session-row.tsx",
    `import { Link } from "expo-router";\n`,
    `import { Link } from "expo-router";\nimport { markStep } from "../bench/bench.ts";\n`,
  ],
  [
    "src/inbox/session-row.tsx",
    `onPress={() => Keyboard.dismiss()}`,
    `onPress={() => { markStep("chatTap"); Keyboard.dismiss(); }}`,
  ],
  [
    "src/chat/active-chat.tsx",
    `import type { ReactNode } from "react";\n`,
    `import type { ReactNode } from "react";\nimport { useDrew } from "../bench/bench.ts";\n`,
  ],
  [
    "src/chat/active-chat.tsx",
    `  const status = useHostStatus(fresh);\n`,
    `  const status = useHostStatus(fresh);
  useDrew("chat", snapshot !== undefined);
  useDrew("chatFresh", fresh);
  const words = snapshot?.live?.items.flatMap((item) => item.text?.match(/benchword\\d/gu) ?? []) ?? [];
  useDrew(words.at(-1) ?? "", words.length > 0);
`,
  ],
];

const app = process.argv[2];
if (app === undefined) throw new Error("Pass the copy of apps/ios to instrument.");

for (const [file, anchor, replacement] of INSERTS) {
  const path = join(app, file);
  const text = readFileSync(path, "utf8");
  if (text.split(anchor).length !== 2) {
    throw new Error(`${file} doesn't have this exactly once, so update instrument.ts:\n${anchor}`);
  }
  writeFileSync(
    path,
    text.replace(anchor, () => replacement),
  );
}
copyFileSync(join(import.meta.dirname, "Timeline.swift"), join(app, NATIVE, "Timeline.swift"));
