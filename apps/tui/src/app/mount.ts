import { CliRenderEvents, SyntaxStyle } from "@opentui/core";
import type { CliRenderer } from "@opentui/core";
import type { IdChat, StoreModel, StoreThinking } from "@nyte-ai/sdk/server";
import { RendererContext, _render, createComponent } from "@opentui/solid";
import { createEffect, createMemo, createRoot, createSignal } from "solid-js";
import type { Ports } from "../effects/ports.ts";
import { createRunner } from "../effects/runner.ts";
import type { Runner } from "../effects/runner.ts";
import type { ProgramStatus } from "../lib/program-status.ts";
import { themeFor } from "../lib/theme.ts";
import type { CliTheme } from "../lib/theme.ts";
import { initialState } from "../model/state.ts";
import { Screen } from "../ui/screen.tsx";
import { AppProvider } from "./context.tsx";
import type { Syntax } from "./context.tsx";
import { createKeymap, installKeys } from "./keys.ts";
import { createStore } from "./store.ts";
import type { Store } from "./store.ts";

export interface AppStart {
  readonly cwd: string;
  readonly target: IdChat;
  readonly created: boolean;
  readonly resumeLatest: boolean;
  readonly model: StoreModel | null;
  readonly thinking: StoreThinking | null;
  readonly browser: "host" | "elsewhere";
  /** Whether the app paints in colour. When false, it paints in shades of grey, as `NO_COLOR` asks. */
  readonly color: boolean;
  /** The server's name when it runs on another Mac; null when it runs on this one. */
  readonly host?: string | null;
  /** What the screen says first, such as that this Mac just paired. */
  readonly notice?: string;
}

export interface MountedApp {
  readonly runner: Runner;
  readonly store: Store;
  close(): void;
}

function syntaxStyles(theme: CliTheme, renderer: CliRenderer): Syntax {
  const style = (subtle: boolean): SyntaxStyle =>
    SyntaxStyle.fromStyles(
      {
        default: { fg: subtle ? theme.dim : theme.foreground },
        keyword: { fg: subtle ? theme.dim : theme.code },
        string: { fg: subtle ? theme.dim : theme.string },
        number: { fg: subtle ? theme.dim : theme.number },
        comment: { fg: theme.dim, italic: true },
        function: { fg: subtle ? theme.dim : theme.user },
        type: { fg: subtle ? theme.dim : theme.type },
        operator: { fg: subtle ? theme.dim : theme.operator },
        punctuation: { fg: theme.dim },
        "markup.heading": { fg: subtle ? theme.dim : theme.foreground, bold: true },
        "markup.strong": { fg: subtle ? theme.dim : theme.foreground, bold: true },
        "markup.italic": { italic: true },
        "markup.raw": { fg: subtle ? theme.dim : theme.code },
        "markup.link": { fg: theme.link, underline: true },
        "markup.list": { fg: theme.dim },
        "markup.quote": { fg: theme.dim, italic: true },
      },
      renderer.nativeScene,
    );

  return { normal: style(false), subtle: style(true) };
}

function sameProgramStatus(a: ProgramStatus, b: ProgramStatus): boolean {
  return (
    a.state === b.state &&
    a.msg === b.msg &&
    a.title === b.title &&
    a.server === b.server &&
    (a.state !== "blocked" || (b.state === "blocked" && a.kind === b.kind))
  );
}

export function mountApp(renderer: CliRenderer, ports: Ports, start: AppStart): MountedApp {
  return createRoot((dispose) => {
    const runner = createRunner(ports, (msg) => store.dispatch(msg));

    const store = createStore(
      initialState({
        cwd: start.cwd,
        chat: start.target,
        created: start.created,
        resumeLatest: start.resumeLatest,
        model: start.model,
        thinking: start.thinking,
        browser: start.browser,
        host: start.host ?? null,
        ...(start.notice === undefined ? {} : { notice: { tone: "ok", text: start.notice } }),
      }),
      (effect) => runner.run(effect),
    );

    const [mode, setMode] = createSignal(renderer.themeMode);
    const theme = createMemo(() => themeFor(store.screen().theme, mode(), start.color));
    const syntax = createMemo(() => syntaxStyles(theme(), renderer));
    const onTheme = (): void => void setMode(renderer.themeMode);

    renderer.on(CliRenderEvents.THEME_MODE, onTheme);

    const title = createMemo(() => store.screen().title);
    const program = createMemo(() => store.screen().program, undefined, {
      equals: sameProgramStatus,
    });
    const resume = createMemo(() => store.screen().resume);

    createEffect(() => {
      const value = title();

      ports.terminal.setTitle(value === "" ? "Nyte" : `Nyte - ${value}`);
    });
    createEffect(() => ports.terminal.programStatus(program()));
    createEffect(() => ports.terminal.programResume(resume()));

    const onFocus = (): void => {
      ports.connection.wake();
      store.dispatch({ kind: "focus", focused: true });
    };
    const onBlur = (): void => store.dispatch({ kind: "focus", focused: false });

    renderer.on(CliRenderEvents.FOCUS, onFocus);
    renderer.on(CliRenderEvents.BLUR, onBlur);

    const uninstallKeys = installKeys(renderer, createKeymap(renderer), store);

    const unmount = _render(
      () =>
        createComponent(RendererContext.Provider, {
          value: renderer,
          get children() {
            return createComponent(AppProvider, {
              value: {
                screen: store.screen,
                dispatch: (msg) => store.dispatch(msg),
                theme,
                syntax,
                attach: {
                  composer: (run) => ports.composer.attach(run),
                  scroll: (run) => ports.scroll.attach(run),
                },
              },
              get children() {
                return createComponent(Screen, {});
              },
            });
          },
        }),
      renderer.root,
    );

    runner.start(start.created ? start.target : null);

    if (!start.created) store.dispatch({ kind: "blank", chat: start.target });

    return {
      runner,
      store,
      close() {
        uninstallKeys();
        renderer.off(CliRenderEvents.THEME_MODE, onTheme);
        renderer.off(CliRenderEvents.FOCUS, onFocus);
        renderer.off(CliRenderEvents.BLUR, onBlur);
        runner.dispose();
        unmount();
        dispose();
      },
    };
  });
}
