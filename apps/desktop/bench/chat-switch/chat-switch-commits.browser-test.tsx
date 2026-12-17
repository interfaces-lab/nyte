import { traceHook } from "./chat-switch-hook.ts";
import { createRoot } from "react-dom/profiling";
import { MarkdownAnswer } from "../../src/renderer/chat/markdown-answer.tsx";
import { StepEntryView, StepGroupFactsView } from "../../src/renderer/chat/steps/group.tsx";
import { ChatTranscript } from "../../src/renderer/chat/transcript.tsx";
import { UserMessageView } from "../../src/renderer/chat/user-message.tsx";
import { Prose } from "../../src/renderer/shared/prose.tsx";
import type { Fiber } from "./chat-switch-hook.ts";
import { openPage, scenario } from "./chat-switch-measure.tsx";
import { place, timeCallbacks } from "./chat-switch-timing.ts";
import type { FiberCommit, Page, Run, Visit } from "./chat-switch-measure.tsx";
import { ChatScreen } from "../../src/renderer/screens/chat-screen.tsx";
import { chat } from "./chat-switch-server.ts";
import { ChatStage } from "../../src/renderer/screens/chat-stage.tsx";

const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15]);
const HOOK_TAGS = new Set([0, 11, 15]);
const HOST_COMPONENT = 5;
const PERFORMED_WORK = 1;
const ORIGINS_KEPT = 20;
const MOUNTS_KEPT = 6;

const names = new Map<unknown, string>([
  [ChatScreen, "ChatScreen"],
  [ChatStage, "ChatStage"],
  [ChatTranscript, "ChatTranscript"],
  [MarkdownAnswer, "MarkdownAnswer"],
  [Prose, "Prose"],
  [StepEntryView, "StepEntryView"],
  [StepGroupFactsView, "StepGroupFactsView"],
  [UserMessageView, "UserMessageView"],
]);

function innerType(fiber: Fiber): unknown {
  const type = fiber.type;

  if (typeof type === "object" && type !== null) {
    if ("render" in type) return type.render;
    if ("type" in type) return type.type;
  }

  return type;
}

function componentName(fiber: Fiber): string {
  const inner = innerType(fiber);
  const known = names.get(inner) ?? names.get(fiber.type);

  if (known !== undefined) return known;

  return typeof inner === "function" ? `minified:${inner.name}` : `tag ${String(fiber.tag)}`;
}

function shown(value: unknown): string {
  if (value instanceof Element) return `element ${place(value)}`;
  if (value === null || value === undefined) return String(value);
  if (Array.isArray(value)) return `array(${String(value.length)})`;
  if (value instanceof Map) return `Map(${String(value.size)})`;
  if (typeof value === "function") return "function";
  if (typeof value === "object") return `object{${Object.keys(value).slice(0, 4).join(",")}}`;

  if (typeof value === "string") return JSON.stringify(value.slice(0, 40));

  return typeof value === "number" || typeof value === "boolean" ? String(value) : typeof value;
}

function linked(first: unknown, value: "memoizedState" | "memoizedValue"): readonly unknown[] {
  const values: unknown[] = [];
  let node = first;

  while (typeof node === "object" && node !== null && "next" in node) {
    if (value === "memoizedState" && "memoizedState" in node) values.push(node.memoizedState);
    else if (value === "memoizedValue" && "memoizedValue" in node) values.push(node.memoizedValue);
    else break;
    node = node.next;
  }

  return values;
}

function changedHooks(fiber: Fiber): readonly string[] {
  const before = fiber.alternate;

  if (before === null) return [];
  if (!HOOK_TAGS.has(fiber.tag)) {
    return fiber.memoizedState === before.memoizedState
      ? []
      : [`state: ${shown(before.memoizedState)} -> ${shown(fiber.memoizedState)}`];
  }
  const now = linked(fiber.memoizedState, "memoizedState");
  const then = linked(before.memoizedState, "memoizedState");

  return now.flatMap((value, index) =>
    (typeof value === "object" && value !== null && "create" in value && "inst" in value) ||
    (Array.isArray(value) &&
      value.length === 2 &&
      (Array.isArray(value[1]) || value[1] === null)) ||
    value === then[index]
      ? []
      : [`hook ${String(index)}: ${shown(then[index])} -> ${shown(value)}`],
  );
}

function changedContexts(fiber: Fiber): number {
  const now = linked(fiber.dependencies?.firstContext, "memoizedValue");
  const then = linked(fiber.alternate?.dependencies?.firstContext, "memoizedValue");

  return now.filter((value, index) => value !== then[index]).length;
}

function firstElement(fiber: Fiber | null): Element | undefined {
  for (let each = fiber; each !== null; each = each.sibling) {
    if (each.tag === HOST_COMPONENT && each.stateNode instanceof Element) return each.stateNode;
    const found = firstElement(each.child);

    if (found !== undefined) return found;
  }

  return undefined;
}

function firstComponent(fiber: Fiber | null): Fiber | undefined {
  for (let each = fiber; each !== null; each = each.sibling) {
    if (COMPONENT_TAGS.has(each.tag)) return each;
    const found = firstComponent(each.child);

    if (found !== undefined) return found;
  }

  return undefined;
}

function countComponents(fiber: Fiber | null): number {
  let total = 0;

  for (let each = fiber; each !== null; each = each.sibling) {
    total += (COMPONENT_TAGS.has(each.tag) ? 1 : 0) + countComponents(each.child);
  }

  return total;
}

const located = (fiber: Fiber): string => {
  const element = firstElement(fiber.tag === HOST_COMPONENT ? fiber : fiber.child);

  return element === undefined ? "no element" : place(element);
};

function traceCommit(root: { readonly current: Fiber }, unmounted: number): FiberCommit {
  const started = performance.now();
  let rendered = 0;
  let mounted = 0;
  const origins: FiberCommit["origins"][number][] = [];
  const mounts: FiberCommit["mounts"][number][] = [];
  let originsTotal = 0;

  const visit = (parent: Fiber): void => {
    if (parent.alternate !== null && parent.child === parent.alternate.child) return;

    for (let child = parent.child; child !== null; child = child.sibling) {
      if (child.alternate === null) {
        const components = (COMPONENT_TAGS.has(child.tag) ? 1 : 0) + countComponents(child.child);
        const top = COMPONENT_TAGS.has(child.tag) ? child : firstComponent(child.child);

        mounted += components;
        if (components > 0) {
          mounts.push({
            component: top === undefined ? "none" : componentName(top),
            components,
            where: located(child),
          });
        }
        continue;
      }

      if (COMPONENT_TAGS.has(child.tag) && (child.flags & PERFORMED_WORK) !== 0) {
        const sameProps = child.memoizedProps === child.alternate.memoizedProps;
        const hooks = changedHooks(child);
        const contexts = changedContexts(child);

        rendered += 1;
        if (sameProps || hooks.length > 0) {
          originsTotal += 1;
          if (origins.length < ORIGINS_KEPT) {
            origins.push({
              component: componentName(child),
              sameProps,
              changedHooks: hooks,
              changedContexts: contexts,
              where: located(child),
            });
          }
        }
      }
      visit(child);
    }
  };

  visit(root.current);

  return {
    at: started,
    rendered,
    mounted,
    unmounted,
    traceMs: Math.round((performance.now() - started) * 10) / 10,
    originsTotal,
    origins,
    mounts: mounts.toSorted((a, b) => b.components - a.components).slice(0, MOUNTS_KEPT),
  };
}

/** The commit trace as JSON: 20-turn cold opens at 0 ms, with every commit's Profiler times and origins. */
export interface CommitsReport {
  readonly window: Page["window"];
  readonly hookInjected: boolean;
  readonly warmup: Visit;
  readonly runs: readonly Run[];
  readonly errors: readonly string[];
}

export async function run(): Promise<string> {
  const fibers: FiberCommit[] = [];

  traceHook.listener = (root) => {
    fibers.push(traceCommit(root, traceHook.unmounted));
  };
  const page = await openPage();
  const callbacks = timeCallbacks(true);
  const plan = { sentinel: page.sentinel, mount: createRoot, fibers, callbacks };
  const warm = chat("w", "Warmup");
  const warmup = await scenario({ ...plan, name: "warmup", delay: 0, first: warm, steps: [] });
  const a = chat("ca", "Alpha");
  const b = chat("cb", "Bravo");
  const opens = await scenario({
    ...plan,
    name: "commits",
    delay: 0,
    first: a,
    steps: [{ to: b }, { to: a }, { to: b }, { to: a }],
  });
  const report: CommitsReport = {
    window: page.window,
    hookInjected: traceHook.injected,
    warmup: warmup.mount,
    runs: [opens],
    errors: page.errors.slice(0, 20),
  };

  return JSON.stringify(report);
}
