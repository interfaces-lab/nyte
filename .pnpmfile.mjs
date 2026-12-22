function beforePacking(manifest) {
  if (manifest.name === "@nyte-ai/ui") delete manifest.optionalDependencies;

  return manifest;
}

/**
 * `beforePacking` drops `optionalDependencies` from the packed `@nyte-ai/ui` manifest. Those are
 * the Central Icons sets, which need a licence and can't ship, and `publishConfig` can't override
 * that field.
 */
export const hooks = { beforePacking };
