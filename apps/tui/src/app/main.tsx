import { open } from "@nyte-ai/sdk/connect";
import { connect } from "@nyte-ai/sdk/server";
import type { IdChat } from "@nyte-ai/sdk/server";
import process from "node:process";
import { CliRenderer, CliRenderEvents, NativeSession, SyntaxStyle } from "@opentui/core";
import { RendererContext, _render, createComponent } from "@opentui/solid";
import { createEffect, createMemo, createRoot, createSignal } from "solid-js";
import { createHandle, uuidIds } from "../effects/ports.ts";
import type { Ports } from "../effects/ports.ts";
import { createRunner } from "../effects/runner.ts";
import { terminalPort } from "../effects/terminal-port.ts";
import type { Flags } from "../flags.ts";
import { exitStatus, exitWithin, onEnding, watchTerminal } from "../lifecycle.ts";
import type { Ending } from "../lifecycle.ts";
import { createProgramReports } from "../lib/program-reports.ts";
import { takeResumeToken } from "../lib/program-resume.ts";
import { themeFor } from "../lib/theme.ts";
import type { CliTheme } from "../lib/theme.ts";
import { initialState } from "../model/state.ts";
import { serverNotRunning } from "../print.ts";
import { dialer } from "../server/endpoint.ts";
import type { Endpoint } from "../server/endpoint.ts";
import { TUI_RENDERER_CONFIG } from "../services/rendering.ts";
import { registerSyntaxParsers } from "../services/syntax-parsers.ts";
import { Screen } from "../ui/screen.tsx";
import { AppProvider } from "./context.tsx";
import { createKeymap, installKeys } from "./keys.ts";
import { createStore } from "./store.ts";

function syntaxStyle(theme: CliTheme, renderer: CliRenderer): SyntaxStyle {
  return SyntaxStyle.fromStyles(
    {
      default: { fg: theme.foreground },
      keyword: { fg: theme.code },
      string: { fg: theme.string },
      number: { fg: theme.number },
      comment: { fg: theme.dim, italic: true },
      function: { fg: theme.user },
      type: { fg: theme.type },
      operator: { fg: theme.operator },
      punctuation: { fg: theme.dim },
      "markup.heading": { fg: theme.foreground, bold: true },
      "markup.strong": { fg: theme.foreground, bold: true },
      "markup.italic": { italic: true },
      "markup.raw": { fg: theme.code },
      "markup.link": { fg: theme.link, underline: true },
      "markup.list": { fg: theme.dim },
      "markup.quote": { fg: theme.dim, italic: true },
    },
    renderer.nativeScene,
  );
}

/** Runs the full-screen chat until the user quits or the terminal goes away, and answers with the exit code. */
export async function runTui(flags: Flags, endpoint: Endpoint): Promise<number> {
  // WARNING: take the token before anything is spawned. A child that inherits it can register a command the terminal later runs as the user.
  const resumeToken = takeResumeToken(process.env);
  const dial = dialer(endpoint);
  const probe = connect(dial());

  await probe.call("server.version", {}).catch((cause: unknown) => {
    throw serverNotRunning(endpoint, cause instanceof Error ? cause.message : String(cause));
  });
  probe.close();

  const signalled = Promise.withResolvers<Ending>();

  const stopEnding = onEnding((ending) => {
    exitWithin(exitStatus(ending));
    signalled.resolve(ending);
  });

  registerSyntaxParsers();
  const native = new NativeSession(process.stdout);

  const renderer = new CliRenderer(
    process.stdin,
    process.stdout,
    process.stdout.columns || 80,
    process.stdout.rows || 24,
    {
      ...TUI_RENDERER_CONFIG,
      nativeSession: native,
      exitOnCtrlC: false,
      autoFocus: false,
      enableMouseMovement: true,
      clearOnShutdown: true,
      openConsoleOnError: false,
    },
  );

  await renderer.setupTerminal().catch(async (cause: unknown) => {
    renderer.destroy();
    await renderer.closed.catch(() => undefined);

    throw cause;
  });

  const encoder = new TextEncoder();

  const reports = createProgramReports({
    write: (text) => native.write(encoder.encode(text)),
    token: resumeToken,
    pid: process.pid,
    windows: process.platform === "win32",
    now: () => Date.now(),
  });

  const cwd = process.cwd();

  const terminal = terminalPort(renderer, {
    reports,
    relaunch: {
      cwd,
      home:
        endpoint.kind === "local" && (flags.home ?? process.env["NYTE_HOME"]) !== undefined
          ? endpoint.home
          : null,
      hostUrl: endpoint.kind === "remote" ? endpoint.url : null,
    },
  });

  const continued = (): void => reports.regained();

  if (process.platform !== "win32") process.on("SIGCONT", continued);

  const hungUp = Promise.withResolvers<number>();
  const hangUp = (): void => hungUp.resolve(exitStatus("SIGHUP"));
  const unwatchTerminal = watchTerminal(renderer.stdin, [process.stdout, process.stderr], hangUp);
  renderer.once(CliRenderEvents.DESTROY, hangUp);

  const connection = open(dial);

  const ports: Ports = {
    connection,
    terminal,
    composer: createHandle(),
    scroll: createHandle(),
    ids: uuidIds(),
  };

  const target: IdChat = flags.target.kind === "chat" ? flags.target.id : ports.ids.chat();

  const app = createRoot((dispose) => {
    const runner = createRunner(ports, (msg) => store.dispatch(msg));

    const store = createStore(
      initialState({
        cwd,
        chat: target,
        created: flags.target.kind === "chat",
        resumeLatest: flags.target.kind === "latest",
        model: flags.model ?? null,
        thinking: flags.thinking ?? null,
        browser:
          endpoint.kind === "local" && (process.env["SSH_CONNECTION"] ?? "") === ""
            ? "host"
            : "elsewhere",
      }),
      (effect) => runner.run(effect),
    );

    const [mode, setMode] = createSignal(renderer.themeMode);
    const theme = createMemo(() => themeFor("auto", mode()));
    const syntax = createMemo(() => syntaxStyle(theme(), renderer));
    const onTheme = (): void => void setMode(renderer.themeMode);

    renderer.on(CliRenderEvents.THEME_MODE, onTheme);

    createEffect(() => {
      const { title } = store.screen();

      terminal.setTitle(title === "" ? "Nyte" : `Nyte - ${title}`);
    });
    createEffect(() => terminal.programStatus(store.screen().program));
    createEffect(() => terminal.programResume(store.screen().resume));

    const onFocus = (): void => store.dispatch({ kind: "focus", focused: true });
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

    runner.start(flags.target.kind === "chat" ? target : null);

    if (flags.target.kind !== "chat") store.dispatch({ kind: "blank", chat: target });

    return {
      runner,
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

  const status = await Promise.race([
    app.runner.exited,
    hungUp.promise,
    signalled.promise.then((signal) => exitStatus(signal)),
  ]);

  stopEnding();
  exitWithin(status);
  process.off("SIGCONT", continued);
  const endedByUser = status === 0 || status === exitStatus("SIGINT");
  reports.end(endedByUser ? "user" : "other");
  app.close();
  connection.close();
  unwatchTerminal();
  await terminal.dispose().catch(() => undefined);
  renderer.destroy();
  await renderer.closed.catch(() => undefined);

  return status;
}
