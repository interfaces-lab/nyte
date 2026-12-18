function beforePacking(manifest) {
  if (manifest.name === "@nyte-ai/ui") delete manifest.optionalDependencies;

  return manifest;
}

export const hooks = { beforePacking };
