declare const NYTE_BUILT_VERSION: string | undefined;

/**
 * This build's version, which the server takes only when it is its own: the release's for a built
 * worker, and `dev` when the sources are run, as an unreleased server says too.
 */
export const VERSION = typeof NYTE_BUILT_VERSION === "string" ? NYTE_BUILT_VERSION : "dev";
