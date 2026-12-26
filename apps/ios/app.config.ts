import type { ConfigContext, ExpoConfig } from "expo/config";
import { version } from "./package.json";

type AppVariant = "development" | "preview" | "production";

function resolveVariant(value: string | undefined): AppVariant {
  return value === "development" || value === "preview" ? value : "production";
}

const VARIANTS = {
  development: { name: "Nyte Dev", scheme: "nyte-dev", suffix: ".dev" },
  preview: { name: "Nyte Preview", scheme: "nyte-preview", suffix: ".preview" },
  production: { name: "Nyte", scheme: "nyte", suffix: "" },
} as const;

function appVersion(release: string | undefined): { version: string; buildNumber?: string } {
  const match =
    release === undefined ? null : /^(\d+\.\d+\.\d+)(?:-nightly\.(\d+)\.(\d+))?$/u.exec(release);

  if (match === null) return { version };

  const [, core, date, run] = match;

  return date === undefined || run === undefined
    ? { version: core ?? version }
    : { version: core ?? version, buildNumber: `${date}.${run}` };
}

function apsEnvironment(variant: AppVariant): "development" | "production" {
  return variant === "development" ? "development" : "production";
}

function pushEnvironment(variant: AppVariant): "sandbox" | "production" {
  return apsEnvironment(variant) === "development" ? "sandbox" : "production";
}

function runtimeVersion(variant: AppVariant): ExpoConfig["runtimeVersion"] {
  return variant === "development" ? { policy: "appVersion" } : { policy: "fingerprint" };
}

// WARNING: EAS Build adds the channel only to builds it makes. Without this, no update reaches a preview built on a Mac.
function updates(variant: AppVariant, base: ExpoConfig["updates"]): ExpoConfig["updates"] {
  return variant === "preview"
    ? { ...base, requestHeaders: { "expo-channel-name": variant } }
    : base;
}

function infoPlist(
  variant: AppVariant,
  base: NonNullable<ExpoConfig["ios"]>["infoPlist"],
): NonNullable<ExpoConfig["ios"]>["infoPlist"] {
  return variant === "development"
    ? { ...base, NSAppTransportSecurity: { NSAllowsArbitraryLoads: true } }
    : base;
}

const VARIANT_PLUGINS = new Set<string | undefined>([
  "@use-voltra/ios-client",
  "expo-dev-client",
  "expo-notifications",
]);

export default ({ config }: ConfigContext): ExpoConfig => {
  const variantName = resolveVariant(process.env.APP_VARIANT);
  const variant = VARIANTS[variantName];
  const bundleIdentifier = `dev.nyte.ios${variant.suffix}`;
  const basePlugins = config.plugins ?? [];
  const release = appVersion(process.env.NYTE_RELEASE_VERSION);

  return {
    ...config,
    name: variant.name,
    version: release.version,
    slug: config.slug ?? "nyte-ios",
    scheme: variant.scheme,
    runtimeVersion: runtimeVersion(variantName),
    updates: updates(variantName, config.updates),
    ios: {
      ...config.ios,
      bundleIdentifier,
      ...(release.buildNumber === undefined ? {} : { buildNumber: release.buildNumber }),
      infoPlist: infoPlist(variantName, config.ios?.infoPlist),
    },
    extra: {
      ...withoutGeneratedExtensions(config.extra),
      pushEnvironment: pushEnvironment(variantName),
    },
    plugins: [
      ...basePlugins.filter(
        (plugin) => !VARIANT_PLUGINS.has(Array.isArray(plugin) ? plugin[0] : plugin),
      ),
      ["expo-dev-client", { addGeneratedScheme: variantName === "development" }],
      // WARNING: an earlier plugin's entitlements edit wins, so this must precede Voltra's `development`.
      ["./plugins/with-aps-environment.cjs", { environment: apsEnvironment(variantName) }],
      [
        "@use-voltra/ios-client",
        {
          groupIdentifier: `group.${bundleIdentifier}`,
          enablePushNotifications: true,
          liveActivities: [{ id: "nyte_work", entry: "./src/activity/live-activity.tsx" }],
        },
      ],
      ["expo-notifications", { mode: apsEnvironment(variantName) }],
      "./plugins/with-app-intents.cjs",
      "./plugins/with-tailscale-core.cjs",
    ],
  };
};

function withoutGeneratedExtensions(extra: ExpoConfig["extra"]): ExpoConfig["extra"] {
  if (extra === undefined) return undefined;
  const eas: unknown = extra["eas"];

  if (eas === null || typeof eas !== "object") return extra;
  const keptEas = Object.fromEntries(Object.entries(eas).filter(([key]) => key !== "build"));

  return { ...extra, eas: keptEas };
}
