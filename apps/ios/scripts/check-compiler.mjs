import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { transformFileAsync } from "@babel/core";
import reactCompiler from "babel-plugin-react-compiler";

const root = join(import.meta.dirname, "..", "src");

const sources = readdirSync(root, { recursive: true, encoding: "utf8" })
  .filter((file) => /\.tsx?$/u.test(file) && !/\.test\./u.test(file))
  .map((file) => join(root, file));

const failures = [];

const logger = {
  logEvent(filename, event) {
    if (event.kind !== "CompileError" && event.kind !== "PipelineError") return;
    const detail = event.detail ?? {};
    const line = event.fnLoc?.start?.line ?? detail.loc?.start?.line ?? "?";
    const reason = detail.reason ?? detail.options?.reason ?? event.data ?? "unknown reason";
    failures.push(`${relative(root, filename ?? "")}:${line} ${reason}`);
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

if (failures.length > 0) {
  process.stderr.write(
    `React Compiler skipped ${String(failures.length)} function(s). Rewrite the code it can't compile:\n${failures.join("\n")}\n`,
  );
  process.exit(1);
}
