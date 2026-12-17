import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { test } from "node:test";

const run = promisify(execFile);

const here = import.meta.dirname;

const source = `export function Fixture({ count }: { readonly count: number | undefined }) {
  return (
    <section>
      <p>Saved — you can close this window.</p>
      <p>All set!</p>
      <Button aria-label="Start now!">Go</Button>
      <Row title="Model — cost per chat" description={"Fast!"} />
      <p>{count ?? "—"}</p>
      <td>—</td>
      <p>Saved. You can close this window.</p>
      <code>a != b</code>
      <Link href="/docs/a—b" className="x!" />
      <Row title={\`\${String(count)} — total\`} />
    </section>
  );
}
`;

await test("plain-punctuation flags em dashes and exclamation marks in copy", async () => {
  const directory = mkdtempSync(join(tmpdir(), "nyte-plain-punctuation-"));

  try {
    const fixture = join(directory, "fixture.tsx");
    const config = join(directory, "oxlintrc.json");
    writeFileSync(fixture, source);
    writeFileSync(
      config,
      JSON.stringify({
        categories: {},
        jsPlugins: [join(here, "index.js")],
        rules: { "nyte-copy/plain-punctuation": "error" },
      }),
    );

    const result = await run("node", [
      join(here, "../../../node_modules/oxlint/bin/oxlint"),
      "--config",
      config,
      "--format",
      "json",
      fixture,
    ]).catch((error) => ({ stdout: String(error?.stdout ?? "") }));

    const report = JSON.parse(result.stdout);
    const found = report.diagnostics
      .map(
        (entry) =>
          `${String(entry.labels[0].span.line)} ${entry.message.split('" uses ')[1].split(".")[0]}`,
      )
      .sort();

    assert.deepEqual(found, [
      "4 an em dash",
      "5 an exclamation mark",
      "6 an exclamation mark",
      "7 an em dash",
      "7 an exclamation mark",
    ]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
