const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { withDangerousMod } = require("expo/config-plugins");

const SCRIPT = path.join(__dirname, "../modules/nyte-tailscale/scripts/build-core.sh");

const withTailscaleCore = (config) =>
  withDangerousMod(config, [
    "ios",
    (mod) => {
      execFileSync("sh", [SCRIPT], { stdio: "inherit" });

      return mod;
    },
  ]);

module.exports = withTailscaleCore;
