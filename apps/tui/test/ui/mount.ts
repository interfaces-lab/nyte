import { SyntaxStyle } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";
import { RendererContext, _render, createComponent } from "@opentui/solid";
import { createMemo, createRoot } from "solid-js";
import { AppProvider } from "../../src/app/context.tsx";
import type { App } from "../../src/app/context.tsx";
import { createStore } from "../../src/app/store.ts";
import { themeFor } from "../../src/lib/theme.ts";
import type { Effect } from "../../src/model/effect.ts";
import type { State } from "../../src/model/state.ts";

export async function mountUi(options: {
  readonly width: number;
  readonly height: number;
  readonly state: State;
  readonly view: Parameters<typeof createComponent>[0];
  readonly onEffect?: (effect: Effect) => void;
  readonly attach?: Partial<App["attach"]>;
}) {
  const setup = await createTestRenderer({ width: options.width, height: options.height });
  const theme = themeFor("auto", "dark", true);
  const style = SyntaxStyle.fromStyles(
    { default: { fg: theme.foreground } },
    setup.renderer.nativeScene,
  );
  const { store, dispose, unmount } = createRoot((end) => {
    const mounted = createStore(options.state, options.onEffect ?? (() => undefined));
    const shownTheme = createMemo(() => theme);
    const shownSyntax = createMemo(() => ({ normal: style, subtle: style }));

    const stop = _render(
      () =>
        createComponent(RendererContext.Provider, {
          value: setup.renderer,
          get children() {
            return createComponent(AppProvider, {
              value: {
                screen: mounted.screen,
                dispatch: (msg) => mounted.dispatch(msg),
                theme: shownTheme,
                syntax: shownSyntax,
                attach: {
                  composer: () => () => undefined,
                  scroll: () => () => undefined,
                  ...options.attach,
                },
              },
              get children() {
                return createComponent(options.view, {});
              },
            });
          },
        }),
      setup.renderer.root,
    );

    return { store: mounted, dispose: end, unmount: stop };
  });

  return {
    setup,
    store,
    async close() {
      unmount();
      dispose();
      await setup.dispose();
    },
  };
}
