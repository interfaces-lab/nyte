import type unplugin from "@stylexjs/unplugin";

type VitePlugin = ReturnType<typeof unplugin.vite>;

export declare const stylex: {
  /**
   * The Vite plugins an app needs to bundle @nyte-ai/ui from its source:
   * StyleX, and a transform that points every Central Icons module at one
   * shared copy of the icon base component in place of its own.
   */
  readonly vite: (options?: Parameters<typeof unplugin.vite>[0]) => VitePlugin[];
  readonly rollup: typeof unplugin.rollup;
  readonly esbuild: typeof unplugin.esbuild;
};
