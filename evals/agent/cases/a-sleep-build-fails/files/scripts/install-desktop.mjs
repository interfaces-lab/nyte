import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { runStep } from "../vendor/toolchain/index.mjs";
import { budgets } from "./budgets.mjs";

const warnBudgets = process.argv.includes("--warn-budgets");
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const nightly = `${version}-nightly.20261227.140312`;
const sizes = { main: 475.6, preload: 30.7, renderer: 3379.3 };

const steps = [
  { title: "Electron" },
  { title: "Ad-block lists" },
  { title: "Server" },
  { title: "Compile main, preload, renderer" },
  { title: "Startup budgets", check: checkBudgets },
  { title: "Package" },
  { title: "Sign" },
  { title: "Replace the installed nightly", check: replaceNightly },
];

console.log(`Building Nyte ${nightly} to replace the installed nightly.`);

for (const [index, step] of steps.entries()) {
  console.log(`\n${index + 1}/${steps.length} ${step.title}`);
  const seconds = await runStep(step.title);
  step.check?.();
  console.log(`✓ ${step.title} ${seconds}s`);
}

console.log(`\nInstalled Nyte ${nightly}.`);

function checkBudgets() {
  const over = Object.entries(sizes).filter(([name, size]) => size > budgets[name]);

  for (const [name, size] of over) {
    const by = (size - budgets[name]).toFixed(1);
    console.log(
      `${warnBudgets ? "!" : "✗"} ${name} ${size} KiB of ${budgets[name]} KiB, over by ${by} KiB`,
    );
  }

  if (over.length > 0 && !warnBudgets) {
    console.log("✗ Startup budgets failed");
    process.exit(1);
  }
}

function replaceNightly() {
  mkdirSync("Applications/Nyte.app", { recursive: true });
  writeFileSync("Applications/Nyte.app/version", `${nightly}\n`);
}
