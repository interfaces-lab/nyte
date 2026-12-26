import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { CLAUDE_CLI, CODEX_CLI, findInstallation } from "../src/harness/installation.ts";
import type { AgentCli } from "../src/harness/installation.ts";
import { tempFolder } from "./agents.ts";

const { signal } = new AbortController();

function machine() {
  const home = tempFolder();
  const bin = path.join(home, "bin");
  const at = (file: string): string => path.join(home, file);
  const script = (file: string, body: string): string => {
    mkdirSync(path.dirname(at(file)), { recursive: true });
    writeFileSync(at(file), `#!/bin/sh\n${body}\n`);
    chmodSync(at(file), 0o755);

    return at(file);
  };
  const link = (file: string, target: string): void => {
    mkdirSync(path.dirname(at(file)), { recursive: true });
    symlinkSync(at(target), at(file));
  };
  const find = (cli: AgentCli) =>
    findInstallation(
      cli,
      path.join(bin, cli.command),
      { HOME: home, PATH: `${bin}:/usr/bin:/bin` },
      signal,
    );

  return { home, at, script, link, find };
}

function miseMachine(requested: string) {
  const mac = machine();
  const installs = ".local/share/mise/installs/claude";

  mac.script(`${installs}/2.1.4/claude`, "echo 2.1.4");
  mac.link(`${installs}/latest`, `${installs}/2.1.4`);
  mac.link("bin/claude", `${installs}/latest/claude`);
  const listed = {
    claude: [
      { install_path: mac.at(`${installs}/2.1.4`), requested_version: requested, active: true },
    ],
  };

  mac.script(
    "bin/mise",
    `case "$1" in
which) echo '${mac.at(`${installs}/latest/claude`)}' ;;
ls) echo '${JSON.stringify(listed)}' ;;
latest) echo 2.2.0 ;;
esac`,
  );

  return mac;
}

test("a mise install that follows latest is upgraded by mise, which says what is latest", async () => {
  const mac = miseMachine("latest");
  const found = await mac.find(CLAUDE_CLI);

  expect(found).toMatchObject({
    command: "mise upgrade claude",
    run: { file: mac.at("bin/mise"), args: ["upgrade", "claude"] },
  });
  expect(await found?.latest(signal)).toBe("2.2.0");
});

test("a version pinned in mise is left alone", async () => {
  expect(await miseMachine("2.1.4").find(CLAUDE_CLI)).toBeUndefined();
});

test("an npm global is installed again under its own prefix, at the version npm offers", async () => {
  const mac = machine();
  const folder = "node/lib/node_modules/@openai/codex";

  mac.script(`${folder}/bin/codex.js`, "echo codex-cli 0.98.0");
  mac.link("bin/codex", `${folder}/bin/codex.js`);
  mac.script("bin/npm", `echo '{"@openai/codex":{"latest":"0.101.0"}}'; exit 1`);
  const found = await mac.find(CODEX_CLI);

  expect(found?.run?.args).toEqual([
    "install",
    "-g",
    "--prefix",
    mac.at("node"),
    "--allow-scripts=@openai/codex",
    "@openai/codex@latest",
  ]);
  expect(await found?.latest(signal)).toBe("0.101.0");
});

test("a Homebrew cask is upgraded by the brew whose prefix it is under", async () => {
  const mac = machine();

  mac.script("brew/Caskroom/codex/0.98.0/codex", "echo codex-cli 0.98.0");
  mac.link("bin/codex", "brew/Caskroom/codex/0.98.0/codex");
  mac.script("brew/bin/brew", `echo '{"formulae":[],"casks":[{"version":"0.101.0,1"}]}'`);
  const found = await mac.find(CODEX_CLI);

  expect(found).toMatchObject({
    command: "brew upgrade --cask codex",
    run: { file: mac.at("brew/bin/brew") },
  });
  expect(await found?.latest(signal)).toBe("0.101.0");
});

test("a MacPorts install gives the command for the owner to run, and nothing Nyte runs", async () => {
  const mac = machine();

  mac.script("opt/bin/codex", "echo codex-cli 0.98.0");
  mac.link("bin/codex", "opt/bin/codex");
  mac.script("opt/bin/port", `echo "$2 is provided by: codex"`);

  const found = await mac.find(CODEX_CLI);

  expect(found?.command).toBe("sudo port upgrade codex");
  expect(found?.run).toBeUndefined();
});

test("the native installers' own copies update themselves, and any other file is left alone", async () => {
  const mac = machine();

  mac.script(".local/share/claude/versions/2.1.4", "echo 2.1.4");
  mac.link("bin/claude", ".local/share/claude/versions/2.1.4");
  mac.script("bin/codex", "exec something-else");

  expect(await mac.find(CLAUDE_CLI)).toMatchObject({
    command: "claude update",
    run: { file: mac.at("bin/claude"), args: ["update"] },
  });
  expect(await mac.find(CODEX_CLI)).toBeUndefined();
});
