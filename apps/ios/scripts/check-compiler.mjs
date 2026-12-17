import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { transformFileAsync } from "@babel/core";
import reactCompiler from "babel-plugin-react-compiler";

const repoRoot = join(import.meta.dirname, "..", "..", "..");
const iosSrc = join(import.meta.dirname, "..", "src");
const sdkReact = join(repoRoot, "packages", "sdk", "src", "react");

const roots = [iosSrc, sdkReact];
const sources = roots.flatMap((dir) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/u.test(file) && !/\.test\./u.test(file))
    .map((file) => join(dir, file)),
);

const requiredHotFiles = new Set([
  join(iosSrc, "chat", "active-chat.tsx"),
  join(iosSrc, "chat", "activity-timing.ts"),
  join(iosSrc, "chat", "agent-group.tsx"),
  join(iosSrc, "chat", "agents-pill.tsx"),
  join(iosSrc, "chat", "answer-text.tsx"),
  join(iosSrc, "chat", "chat-dock.tsx"),
  join(iosSrc, "chat", "chat-header.tsx"),
  join(iosSrc, "chat", "chat-model-chip.tsx"),
  join(iosSrc, "chat", "chat-screen.tsx"),
  join(iosSrc, "chat", "chat-tasks.tsx"),
  join(iosSrc, "chat", "markdown.tsx"),
  join(iosSrc, "chat", "message-scroller.tsx"),
  join(iosSrc, "chat", "run-sheet.tsx"),
  join(iosSrc, "chat", "run-sheet-row.tsx"),
  join(iosSrc, "chat", "subagent-bar.tsx"),
  join(iosSrc, "chat", "terminals-pill.tsx"),
  join(iosSrc, "chat", "transcript-entry.tsx"),
  join(iosSrc, "chat", "transcript-keeper.ts"),
  join(iosSrc, "chat", "transcript-list.tsx"),
  join(iosSrc, "chat", "user-message.tsx"),
  join(iosSrc, "chat", "work-line.tsx"),
  join(iosSrc, "answers", "chat-asks.tsx"),
  join(sdkReact, "use-feed.ts"),
  join(sdkReact, "use-transcript-feed.ts"),
  join(sdkReact, "use-chat-pages.ts"),
  join(sdkReact, "use-child-rows.ts"),
  join(sdkReact, "questions-state.ts"),
]);

const failures = [];
const compiledFiles = new Map();

const logger = {
  logEvent(filename, event) {
    if (event.kind === "CompileSuccess") {
      if (filename !== null && filename !== undefined) {
        compiledFiles.set(filename, (compiledFiles.get(filename) ?? 0) + 1);
      }
      return;
    }
    if (
      event.kind !== "CompileError" &&
      event.kind !== "PipelineError" &&
      event.kind !== "CompileSkip"
    ) {
      return;
    }
    const detail = event.detail ?? {};
    const line =
      event.fnLoc?.start?.line ?? event.loc?.start?.line ?? detail.loc?.start?.line ?? "?";
    const reason =
      event.reason ?? detail.reason ?? detail.options?.reason ?? event.data ?? "unknown reason";
    failures.push(`${relative(repoRoot, filename ?? "")}:${line} [${event.kind}] ${reason}`);
  },
};

await Promise.all(
  sources.map((file) =>
    transformFileAsync(file, {
      babelrc: false,
      configFile: false,
      parserOpts: { plugins: ["typescript", "jsx"] },
      plugins: [[reactCompiler, { target: "19", logger }]],
    }),
  ),
);

for (const file of requiredHotFiles) {
  if ((compiledFiles.get(file) ?? 0) === 0) {
    failures.push(
      `${relative(repoRoot, file)} [MissingCompileSuccess] expected React Compiler to compile at least one component or hook`,
    );
  }
}

if (failures.length > 0) {
  process.stderr.write(
    `React Compiler skipped ${String(failures.length)} function(s). Rewrite the code it can't compile:\n${failures.join("\n")}\n`,
  );
  process.exit(1);
}
