import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import { CANVAS_LAYOUT_GLOBAL, clampCanvasHeight } from "@nyte-ai/canvas/protocol";
import { CANVAS_PREVIEW_DRIVER } from "../shared/canvas-preview.ts";
import type {
  CanvasPreviewFinding,
  CanvasPreviewReport,
  CanvasPreviewRequest,
} from "../shared/canvas-preview.ts";

export const CANVAS_PREVIEW_WIDTHS = { chat: 808, phone: 358 } as const;

const CONSOLE_KEPT = 40;

const FINDINGS_KEPT = 24;

const CONSOLE_GLOBAL = "__nytePreviewConsole";

export const CanvasLayoutFindingType = Type.Object({
  rule: Type.String(),
  component: Type.String(),
  at: Type.Union([Type.String(), Type.Null()]),
  measured: Type.Number(),
  floor: Type.Number(),
  message: Type.String(),
  fix: Type.String(),
});

type CanvasLayoutFinding = Static<typeof CanvasLayoutFindingType>;

/**
 * The page a preview draws in: the window's page, which loads the canvas shell in a frame and
 * passes it messages, the canvas's frame itself, and the window around them.
 */
export interface CanvasPreviewPage {
  evaluate(expression: string): Promise<unknown>;
  evaluateInCanvas(expression: string): Promise<unknown>;
  resize(width: number, height: number): Promise<void>;
  capture(): Promise<Uint8Array>;
}

const settled = Type.Object({
  height: Type.Number(),
  errors: Type.Array(
    Type.Object({
      phase: Type.Union([Type.Literal("load"), Type.Literal("render")]),
      message: Type.String(),
    }),
  ),
});

const logged = Type.Array(Type.Object({ level: Type.String(), text: Type.String() }));

interface HarnessSetup {
  readonly consoleKept: number;
  readonly console: string;
  readonly layout: string;
}

function installHarness(setup: HarnessSetup): boolean {
  if (setup.console in globalThis) return true;
  const kept = new Array<{ readonly level: string; readonly text: string }>();
  const text = (value: unknown): string => {
    if (typeof value === "string") return value;

    if (value instanceof Error) return value.stack ?? String(value);

    try {
      return JSON.stringify(value) ?? String(value);
    } catch {
      return String(value);
    }
  };

  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    const original = console[level].bind(console);
    console[level] = (...values: unknown[]) => {
      if (kept.length < setup.consoleKept) {
        kept.push({ level, text: values.map(text).join(" ").slice(0, 2000) });
      }
      original(...values);
    };
  }
  Object.defineProperty(globalThis, setup.console, { value: kept });
  const layout: unknown = Object.getOwnPropertyDescriptor(globalThis, setup.layout)?.value;

  if (
    typeof layout === "object" &&
    layout !== null &&
    "arm" in layout &&
    typeof layout.arm === "function"
  ) {
    layout.arm();
  }

  return true;
}

function harness(): string {
  const setup: HarnessSetup = {
    consoleKept: CONSOLE_KEPT,
    console: CONSOLE_GLOBAL,
    layout: CANVAS_LAYOUT_GLOBAL,
  };

  return `(${installHarness.toString()})(${JSON.stringify(setup)})`;
}

async function settle(page: CanvasPreviewPage) {
  const answer = await page.evaluate(`globalThis.${CANVAS_PREVIEW_DRIVER}.settle()`);

  if (!Value.Check(settled, answer)) {
    throw new Error("The canvas preview page answered something unreadable.");
  }

  return answer;
}

const checked = Type.Array(CanvasLayoutFindingType);

async function checkLayout(page: CanvasPreviewPage): Promise<readonly CanvasLayoutFinding[]> {
  const answer = await page.evaluateInCanvas(
    `globalThis[${JSON.stringify(CANVAS_LAYOUT_GLOBAL)}]?.check() ?? []`,
  );

  if (!Value.Check(checked, answer)) {
    throw new Error("The canvas shell answered its layout check with something unreadable.");
  }

  return answer;
}

async function readConsole(page: CanvasPreviewPage) {
  const answer = await page.evaluateInCanvas(`globalThis.${CONSOLE_GLOBAL} ?? []`);

  if (!Value.Check(logged, answer)) {
    throw new Error("The canvas's console answered something unreadable.");
  }

  return answer;
}

function mergeFindings(
  checks: readonly { readonly width: number; readonly findings: readonly CanvasLayoutFinding[] }[],
): CanvasPreviewFinding[] {
  const merged = new Map<string, CanvasPreviewFinding>();

  for (const check of checks) {
    for (const finding of check.findings) {
      const key = `${finding.rule} ${finding.message.replaceAll(/-?\d+(?:\.\d+)?(?= px| ×)/gu, "#")}`;
      const seen = merged.get(key);

      const worse =
        seen === undefined ||
        Math.abs(finding.floor - finding.measured) > Math.abs(seen.floor - seen.measured);

      merged.set(key, {
        ...(worse ? finding : seen),
        widths: [...new Set([...(seen?.widths ?? []), check.width])],
      });
    }
  }

  return [...merged.values()].slice(0, FINDINGS_KEPT);
}

/**
 * Draws a canvas at the chat's width and a phone's, the old host's `runCanvasPreview`: the page
 * holds the canvas until its frame is armed for the layout check and its console is kept, then
 * captures it at the chat's width once its height settles.
 */
export async function runCanvasPreview(
  page: CanvasPreviewPage,
  request: Omit<CanvasPreviewRequest, "id">,
): Promise<CanvasPreviewReport> {
  const { chat, phone } = CANVAS_PREVIEW_WIDTHS;
  await page.resize(chat, 900);

  if (
    (await page.evaluate(
      `globalThis.${CANVAS_PREVIEW_DRIVER}.open(${JSON.stringify(request)})`,
    )) !== true
  ) {
    throw new Error("The canvas shell did not start in the preview.");
  }

  if ((await page.evaluateInCanvas(harness())) !== true) {
    throw new Error("The canvas's frame could not be prepared.");
  }
  await page.evaluate(`globalThis.${CANVAS_PREVIEW_DRIVER}.render()`);

  const wide = await settle(page);
  await page.resize(chat, clampCanvasHeight(wide.height > 0 ? wide.height : 240));
  const narrow = await settle(page);
  const wideFindings = await checkLayout(page);
  const png = await page.capture();
  await page.resize(phone, 900);
  const last = await settle(page);
  const phoneFindings = await checkLayout(page);

  return {
    png,
    heights: { chat: narrow.height, phone: last.height },
    errors: last.errors,
    console: await readConsole(page),
    findings: mergeFindings([
      { width: chat, findings: wideFindings },
      { width: phone, findings: phoneFindings },
    ]),
  };
}
