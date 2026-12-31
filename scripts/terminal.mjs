import process from "node:process";

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

const SPINNER_DELAY_MS = 120;

const SPINNER_TICK_MS = 120;

const PANEL_TICK_MS = 150;

const ROW_WIDTH = 16;

const KIB = 1024;

let ansiPattern;

function stripControl(text) {
  ansiPattern ??= new RegExp(`${String.fromCodePoint(0x1b)}\\[[0-9;?]*[A-Za-z]`, "gu");

  return text.replaceAll(ansiPattern, "");
}

/** Reports whether ANSI color is enabled on a stream for env. */
export function coloredOn(stream, env = process.env) {
  if ("NO_COLOR" in env) return false;
  const force = env["FORCE_COLOR"];

  if (force !== undefined && force !== "") return force !== "0" && force !== "false";

  return Boolean(stream?.isTTY) && env["TERM"] !== "dumb";
}

/** Formats a byte count in KiB or MiB. */
export function formatBytes(bytes) {
  return bytes < KIB * KIB
    ? `${(bytes / KIB).toFixed(1)} KiB`
    : `${(bytes / KIB / KIB).toFixed(1)} MiB`;
}

/** Formats a duration in milliseconds, seconds, or minutes and seconds. */
export function formatDuration(ms) {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const minutes = Math.floor(ms / 60_000);

  return `${minutes}m ${Math.round((ms - minutes * 60_000) / 1000)}s`;
}

/** Formats one aligned key/value row matching the nyte CLI layout. */
export function formatRow(label, value) {
  return label.length >= ROW_WIDTH
    ? `  ${label}\n${" ".repeat(ROW_WIDTH + 2)}${value}\n`
    : `  ${label.padEnd(ROW_WIDTH)}${value}\n`;
}

/** Creates a cli-design terminal writer bound to stderr and env. */
export function createTerminal({
  stderr = process.stderr,
  env = process.env,
  now = () => performance.now(),
  columns,
} = {}) {
  const colored = coloredOn(stderr, env);
  const rich = stderr.isTTY && env["TERM"] !== "dumb";
  const paint = (code, text) => (colored ? `\u001B[${code}m${text}\u001B[0m` : text);
  const bold = (text) => paint("1", text);
  const gutter = (glyph, plain, code) =>
    rich ? `${paint(code, glyph)} ` : plain === "" ? "  " : `${plain} `;
  const width = () => columns ?? stderr.columns ?? 80;

  const emit = (header, rows = [], next = []) => {
    let out = `${header}\n`;

    for (const [label, value] of rows) out += formatRow(label, value);
    for (const step of next) out += `\n  ${step.label}:\n    ${paint("36", step.command)}\n`;
    stderr.write(out);
  };

  return {
    rich,
    bold,
    done: (receipt, rows, next) => emit(`${gutter("✓", "", "32")}${bold(receipt)}`, rows, next),
    note: (text, rows, next) => emit(`  ${text}`, rows, next),
    warn: (message, { rows, next } = {}) =>
      emit(`${gutter("!", "Warning:", "33")}${message}`, rows, next),
    fail: (message, { rows, next } = {}) =>
      emit(`${gutter("✗", "Error:", "31")}${message}`, rows, next),
    heading: (step, title) => stderr.write(`\n  ${step} ${bold(title)}\n`),
    spinner(initialLabel) {
      const started = now();
      let label = initialLabel;
      let frame = 0;
      let active = true;
      let drawn = false;
      let delay;
      let timer;

      const showCursor = () => stderr.write("\u001B[?25h");
      const render = () => {
        const elapsed = formatDuration(now() - started);
        const budget = Math.max(1, width() - elapsed.length - 5);
        const shown = label.length <= budget ? label : label.slice(0, budget);

        if (!drawn) {
          drawn = true;
          stderr.write("\u001B[?25l");
          process.once("exit", showCursor);
        }
        stderr.write(
          `\r\u001B[2K${paint("36", FRAMES[frame++ % FRAMES.length])} ${shown} (${elapsed})`,
        );
      };

      if (rich) {
        delay = setTimeout(() => {
          if (!active) return;
          render();
          timer = setInterval(render, SPINNER_TICK_MS);
          timer.unref?.();
        }, SPINNER_DELAY_MS);
        delay.unref?.();
      } else {
        stderr.write(`  ${label}…\n`);
      }

      return {
        update(nextLabel) {
          if (!active || nextLabel === label) return;
          label = nextLabel;
          if (rich && drawn) render();
          else if (!rich) stderr.write(`  ${label}…\n`);
        },
        stop() {
          if (!active) return now() - started;
          active = false;
          clearTimeout(delay);
          clearInterval(timer);
          if (drawn) {
            stderr.write("\r\u001B[2K");
            process.removeListener("exit", showCursor);
            showCursor();
          }

          return now() - started;
        },
      };
    },
    livePanel({ label = "", max = 6 } = {}) {
      const started = now();
      const lines = [];
      let output = "";
      let printed = 0;
      let frame = 0;
      let active = true;
      const reader = lineReader((line) => {
        lines.push(line);
        if (lines.length > max) lines.splice(0, lines.length - max);
      });
      const erase = () => (printed === 0 ? "" : `\u001B[${printed}A\u001B[J`);
      const showCursor = () => stderr.write("\u001B[?25h");
      const render = () => {
        const tail = [...lines, ...(reader.partial === "" ? [] : [reader.partial])].slice(-max);
        const cap = Math.max(20, width() - 4);
        const elapsed = formatDuration(now() - started);
        const header = label === "" ? elapsed : `${label} (${elapsed})`;
        const block = [
          `  ${paint("36", FRAMES[frame++ % FRAMES.length])} ${header}`,
          ...tail.map((line) => `  │ ${line.length <= cap ? line : line.slice(0, cap)}`),
        ];

        stderr.write(`${erase()}${block.join("\n")}\n`);
        printed = block.length;
      };

      stderr.write("\u001B[?25l");
      process.once("exit", showCursor);
      const timer = setInterval(render, PANEL_TICK_MS);
      timer.unref?.();
      render();

      return {
        push(chunk) {
          output += chunk;
          reader.push(chunk);
        },
        stop() {
          if (!active) return output;
          active = false;
          clearInterval(timer);
          stderr.write(erase());
          printed = 0;
          process.removeListener("exit", showCursor);
          showCursor();

          return output;
        },
      };
    },
    lineLog({ every = 750 } = {}) {
      const started = now();
      let output = "";
      let latest = "";
      let shown = "";
      let timer;
      const reader = lineReader((line) => {
        latest = line;
      });
      const emitLatest = () => {
        timer = undefined;
        if (latest === shown) return;
        shown = latest;
        const cap = Math.max(20, width() - 12);

        stderr.write(
          `  ${formatDuration(now() - started).padStart(6)} │ ${latest.length <= cap ? latest : latest.slice(0, cap)}\n`,
        );
      };

      return {
        push(chunk) {
          output += chunk;
          reader.push(chunk);
          timer ??= setTimeout(emitLatest, every);
        },
        stop() {
          clearTimeout(timer);
          emitLatest();

          return output;
        },
      };
    },
  };
}

function lineReader(onLine) {
  let partial = "";

  return {
    push(chunk) {
      const parts = stripControl(partial + chunk).split("\n");

      partial = parts.pop() ?? "";
      for (const part of parts) {
        const line = part.slice(part.lastIndexOf("\r") + 1).trimEnd();

        if (line !== "") onLine(line);
      }
      partial = partial.slice(partial.lastIndexOf("\r") + 1);
    },
    get partial() {
      return partial;
    },
  };
}
