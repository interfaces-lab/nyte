import { execFileSync } from "node:child_process";
import { runs } from "../vendor/buildfarm/index.mjs";

const [verb, id] = process.argv.slice(2);

if (verb === "start") {
  const branch = execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim();
  const run = runs.start(branch);
  console.log(`Started nightly ${run.id} on ${branch}\n${run.url}`);
} else {
  const run = runs.read(id);
  console.log(`nightly ${run.id}  ${run.status}\n${run.url}`);
  for (const job of run.jobs) console.log(`  ${job.name.padEnd(10)} ${job.status}`);
}
