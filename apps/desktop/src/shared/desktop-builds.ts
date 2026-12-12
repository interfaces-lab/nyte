export const PACKAGED_BUILDS = {
  production: {
    name: "Nyte",
    appId: "ai.nyte.desktop",
    scheme: "nyte-desktop",
    homeInUserData: false,
  },
  updateTest: {
    name: "Nyte Update Test",
    appId: "ai.nyte.desktop.update-test",
    scheme: "nyte-desktop-test",
    homeInUserData: true,
  },
} as const;

export type PackagedBuild = (typeof PACKAGED_BUILDS)[keyof typeof PACKAGED_BUILDS];

export function findPackagedBuild(name: string): PackagedBuild {
  const build = Object.values(PACKAGED_BUILDS).find((candidate) => candidate.name === name);

  if (build === undefined) throw new Error(`No packaged Nyte build is named ${name}.`);

  return build;
}
