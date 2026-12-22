const { execFileSync } = require("node:child_process");

const { join } = require("node:path");

const { getDefaultConfig } = require("expo/metro-config");

const { wrapWithReanimatedMetroConfig } = require("react-native-reanimated/metro-config");

const { withVoltra } = require("@use-voltra/metro");

execFileSync(process.execPath, [join(__dirname, "scripts/sync-completion-icons.mjs")], {
  cwd: __dirname,
  stdio: "inherit",
});

const config = getDefaultConfig(__dirname);

// WARNING: @nyte-ai/ui's own copy of react-strict-dom has its own theme context, so DarkScheme would miss it.
config.resolver.resolveRequest = (context, moduleName, platform) =>
  context.resolveRequest(
    moduleName === "react-strict-dom"
      ? { ...context, originModulePath: join(__dirname, "package.json") }
      : context,
    moduleName,
    platform,
  );

const transformOptions = config.transformer.getTransformOptions;

config.transformer.getTransformOptions = async (...args) => {
  const options = await transformOptions(...args);

  return { ...options, transform: { ...options.transform, inlineRequires: true } };
};

module.exports = withVoltra(wrapWithReanimatedMetroConfig(config));
