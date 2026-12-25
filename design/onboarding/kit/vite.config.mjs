// The desktop renderer from this checkout, so onboarding is drawn as it is on disk, with the shipped kit's sample
// server for its socket. It builds here, apart from the shipped kit's own copy.
import { resolve } from "node:path";
import { mergeConfig } from "vite";
import shipped from "../../shipped/desktop/kit/vite.config.mjs";

export default mergeConfig(shipped, { build: { outDir: resolve(import.meta.dirname, "out/app") } });
