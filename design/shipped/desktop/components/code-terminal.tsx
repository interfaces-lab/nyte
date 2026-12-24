// Written by kit/boards.mjs from kit/scenes/code-terminal.mjs.
import { CodeTerminal as CodeTerminalDrawn } from "../kit/out/scenes/code-terminal.js";
import { CodeTerminalStarting as CodeTerminalStartingDrawn } from "../kit/out/scenes/code-terminal-starting.js";
import { CodeTerminalExited as CodeTerminalExitedDrawn } from "../kit/out/scenes/code-terminal-exited.js";
import { CodeTerminalExitedCode as CodeTerminalExitedCodeDrawn } from "../kit/out/scenes/code-terminal-exited-code.js";
import { CodeTerminalFailed as CodeTerminalFailedDrawn } from "../kit/out/scenes/code-terminal-failed.js";
import { CodeTerminalHidden as CodeTerminalHiddenDrawn } from "../kit/out/scenes/code-terminal-hidden.js";

export function CodeTerminal() {
  return <CodeTerminalDrawn />;
}

export function CodeTerminalStarting() {
  return <CodeTerminalStartingDrawn />;
}

export function CodeTerminalExited() {
  return <CodeTerminalExitedDrawn />;
}

export function CodeTerminalExitedCode() {
  return <CodeTerminalExitedCodeDrawn />;
}

export function CodeTerminalFailed() {
  return <CodeTerminalFailedDrawn />;
}

export function CodeTerminalHidden() {
  return <CodeTerminalHiddenDrawn />;
}
