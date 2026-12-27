set -eu
cd packages/desktop/scripts
node -e '
const fs = require("node:fs");
const source = fs.readFileSync("install-local.mjs", "utf8");
const cut = source.indexOf("const zip = ");
const helpers = source.indexOf("function nightlyVersion()");
const install = `run("ditto", [join(desktop, "dist", "mac-arm64", "Nyte.app"), application]);

console.log(\`Nyte \${version} is installed and open.\`);

`;
fs.writeFileSync("install-local.mjs", source.slice(0, cut) + install + source.slice(helpers));
'
cat > build.mjs <<'END'
import { spawnSync } from "node:child_process";

for (const [command, ...args] of [
  ["electron-vite", "build"],
  ["electron-builder", ...process.argv.slice(process.argv.indexOf("--package") + 1)],
]) {
  const { status } = spawnSync(command, args, { stdio: "inherit" });
  if (status !== 0) process.exit(status ?? 1);
}
END
git commit -qam "desktop: replace the app in place"
