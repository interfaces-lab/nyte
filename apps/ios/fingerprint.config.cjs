module.exports = {
  ignorePaths: [
    "modules/nyte-tailscale/ios/Frameworks/**",
    "modules/nyte-terminal/ios/Frameworks/**",
  ],
  sourceSkips: [
    "PackageJsonAndroidAndIosScriptsIfNotContainRun",
    "ExpoConfigVersions",
    "ExpoConfigRuntimeVersionIfString",
    "EasJson",
    "Easignore",
    "AutolinkingConfigPaths",
    "PackageJsonScriptsAll",
  ],
};
