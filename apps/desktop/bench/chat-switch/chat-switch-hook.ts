/** The fields of a React fiber the commit trace reads. */
export interface Fiber {
  readonly tag: number;
  readonly type: unknown;
  readonly flags: number;
  readonly child: Fiber | null;
  readonly sibling: Fiber | null;
  readonly return: Fiber | null;
  readonly alternate: Fiber | null;
  readonly memoizedState: unknown;
  readonly memoizedProps: unknown;
  readonly dependencies: { readonly firstContext: unknown } | null;
  readonly stateNode: unknown;
}

/** A hook in a function component's list: its state, and the next one. */
export interface HookNode {
  readonly memoizedState: unknown;
  readonly next: HookNode | null;
}

type CommitListener = (root: { readonly current: Fiber }) => void;

/**
 * The part of React DevTools' global hook that `react-dom` calls, plus the counts the bench
 * reads.
 */
export interface DevtoolsHook {
  readonly supportsFiber: true;
  readonly isDisabled: false;
  readonly renderers: Map<number, unknown>;
  /** Whether `react-dom` has registered with the hook, which it does only if the hook loads first. */
  injected: boolean;
  /** How many fibers unmounted since the last commit. */
  unmounted: number;
  /** Called with each commit's fiber root. */
  listener: CommitListener | undefined;
  readonly inject: (internals: unknown) => number;
  readonly checkDCE: () => void;
  readonly onScheduleFiberRoot: () => void;
  readonly onCommitFiberRoot: (id: number, root: { readonly current: Fiber }) => void;
  readonly onPostCommitFiberRoot: () => void;
  readonly onCommitFiberUnmount: () => void;
  readonly setStrictMode: () => void;
}

/** Stands in for React DevTools from before `react-dom` loads, and hands each commit's fiber root to `listener`. */
export const traceHook: DevtoolsHook = {
  supportsFiber: true,
  isDisabled: false,
  renderers: new Map(),
  injected: false,
  unmounted: 0,
  listener: undefined,
  inject: (internals) => {
    traceHook.injected = true;
    traceHook.renderers.set(1, internals);

    return 1;
  },
  checkDCE: () => undefined,
  onScheduleFiberRoot: () => undefined,
  onCommitFiberRoot: (_id, root) => {
    traceHook.listener?.(root);
    traceHook.unmounted = 0;
  },
  onPostCommitFiberRoot: () => undefined,
  onCommitFiberUnmount: () => {
    traceHook.unmounted += 1;
  },
  setStrictMode: () => undefined,
};

Object.assign(globalThis, { __REACT_DEVTOOLS_GLOBAL_HOOK__: traceHook });
