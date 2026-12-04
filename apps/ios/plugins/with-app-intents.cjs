const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { IOSConfig, withInfoPlist } = require("expo/config-plugins");

const SOURCE = join(__dirname, "app-intents", "NyteAppIntents.swift");

const withAppIntents = (config) => {
  const scheme = Array.isArray(config.scheme) ? config.scheme[0] : config.scheme;

  if (typeof scheme !== "string") {
    throw new Error("with-app-intents: the app config needs a scheme for the intents to open");
  }

  const withScheme = withInfoPlist(config, (mod) => {
    mod.modResults.NyteURLScheme = scheme;

    return mod;
  });

  return IOSConfig.XcodeProjectFile.withBuildSourceFile(withScheme, {
    filePath: "NyteAppIntents.swift",
    contents: readFileSync(SOURCE, "utf8"),
    overwrite: true,
  });
};

module.exports = withAppIntents;
