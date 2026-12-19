/* oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- it puts counting wrappers in place of globals, whose types it can only meet by assertion */
/** One resource that was taken and not given back. */
export interface Held {
  /** What kind of resource it is, such as "timeout" or "window listener". */
  readonly kind: string;
  /** Which one it is, such as the delay, the event type or the URL. */
  readonly detail: string;
  /** The first frames of the stack that took it, without the tracker's or Node's own. */
  readonly stack: string;
}

/** The tracker {@link trackResources} returns. */
export interface ResourceBalance {
  /** What is held now that wasn't at the start, or at the last `rebase`. */
  held(): readonly Held[];
  /** Fails, naming each resource still held and where it was taken. */
  expectBalanced(): void;
  /**
   * Counts from here: for what a module takes once and keeps for its lifetime, which a first
   * mount and unmount brings in before the count that matters.
   */
  rebase(): void;
  /**
   * Counts what `read` reports as held, such as the entries of a cache that has to empty: more
   * than it reported at the start, or at the last `rebase`, is held.
   */
  gauge(kind: string, read: () => number): void;
  /** Counts the watches opened through `connection` until each ends. */
  watching<C extends { watch: (...args: never[]) => AsyncIterable<unknown> }>(connection: C): C;
  /** Puts back everything the tracker replaced. */
  restore(): void;
}

type Release = () => void;

const OWN_FRAMES = ["/test/resource-balance.ts", "node:internal", "/node_modules/"];

function takenAt(): string {
  const lines = (new Error("taken").stack ?? "").split("\n").slice(1);
  const ours = lines.filter((line) => !OWN_FRAMES.some((frame) => line.includes(frame)));

  return (ours.length > 0 ? ours : lines)
    .slice(0, 6)
    .map((line) => `    ${line.trim()}`)
    .join("\n");
}

/**
 * Counts what a piece of the renderer takes and has to give back: object URLs, timeouts,
 * intervals, animation frames, listeners on `window` and `document`, Resize, Intersection and
 * Mutation observers that observe something, a connection's open watches, and whatever else a
 * test gauges, such as a cache's entries.
 *
 * A test starts the tracker, exercises the code, unmounts it, and expects the count back where it
 * started. A failure names each resource still held with the stack that took it, which points at
 * the line to fix.
 *
 * Start it after `vi.useFakeTimers()` and restore it before `vi.useRealTimers()`, so it counts the
 * fake timers rather than going around them.
 */
export function trackResources(): ResourceBalance {
  const live = new Map<symbol, Held>();
  let baseline = new Set<symbol>();
  const undo: Release[] = [];

  const take = (kind: string, detail: string): Release => {
    const token = Symbol(kind);

    live.set(token, { kind, detail, stack: takenAt() });

    return () => {
      live.delete(token);
    };
  };

  const replace = <T extends object, K extends keyof T>(target: T, key: K, value: T[K]): void => {
    const original = target[key];

    target[key] = value;
    undo.push(() => {
      target[key] = original;
    });
  };

  const objectUrls = new Map<string, Release>();
  const createObjectURL = URL.createObjectURL.bind(URL);
  const revokeObjectURL = URL.revokeObjectURL.bind(URL);

  replace(URL, "createObjectURL", (object: Blob | MediaSource) => {
    const url = createObjectURL(object);

    objectUrls.set(url, take("object URL", url));

    return url;
  });
  replace(URL, "revokeObjectURL", (url: string) => {
    objectUrls.get(url)?.();
    objectUrls.delete(url);
    revokeObjectURL(url);
  });

  const scheduled = new Map<unknown, Release>();
  const host = globalThis;
  const { setTimeout: after, clearTimeout: cancelAfter, setInterval: every } = host;
  const { clearInterval: cancelEvery } = host;

  replace(host, "setTimeout", ((
    run: (...args: unknown[]) => void,
    ms?: number,
    ...args: unknown[]
  ) => {
    const release = take("timeout", `${String(ms ?? 0)} ms`);
    const id: unknown = after(
      (...given: unknown[]): void => {
        release();
        scheduled.delete(id);
        run(...given);
      },
      ms,
      ...args,
    );

    scheduled.set(id, release);

    return id;
  }) as typeof setTimeout);
  replace(host, "clearTimeout", (id: Parameters<typeof clearTimeout>[0]) => {
    scheduled.get(id)?.();
    scheduled.delete(id);
    cancelAfter(id);
  });
  replace(host, "setInterval", ((
    run: (...args: unknown[]) => void,
    ms?: number,
    ...args: unknown[]
  ) => {
    const id = every(run, ms, ...args);

    scheduled.set(id, take("interval", `every ${String(ms ?? 0)} ms`));

    return id;
  }) as typeof setInterval);
  replace(host, "clearInterval", (id: Parameters<typeof clearInterval>[0]) => {
    scheduled.get(id)?.();
    scheduled.delete(id);
    cancelEvery(id);
  });

  if (typeof host.requestAnimationFrame === "function") {
    const { requestAnimationFrame: frame, cancelAnimationFrame: cancelFrame } = host;
    const frames = new Map<number, Release>();

    replace(host, "requestAnimationFrame", (run: FrameRequestCallback) => {
      const release = take("animation frame", "requestAnimationFrame");
      const id = frame((at) => {
        release();
        frames.delete(id);
        run(at);
      });

      frames.set(id, release);

      return id;
    });
    replace(host, "cancelAnimationFrame", (id: number) => {
      frames.get(id)?.();
      frames.delete(id);
      cancelFrame(id);
    });
  }

  const listened = new Map<string, Release>();
  const listenerIds = new WeakMap<object, number>();
  let nextListener = 0;
  const listenerKey = (
    name: string,
    type: string,
    listener: EventListenerOrEventListenerObject,
    options: boolean | EventListenerOptions | undefined,
  ): string => {
    const capture = typeof options === "boolean" ? options : options?.capture === true;
    let id = listenerIds.get(listener);

    if (id === undefined) {
      id = nextListener += 1;
      listenerIds.set(listener, id);
    }

    return `${name}|${type}|${String(capture)}|${String(id)}`;
  };

  const trackListeners = (target: EventTarget | undefined, name: string): void => {
    if (target === undefined) return;
    const add = target.addEventListener.bind(target);
    const remove = target.removeEventListener.bind(target);

    replace(
      target,
      "addEventListener",
      (
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | AddEventListenerOptions,
      ) => {
        add(type, listener, options);
        if (listener === null) return;
        const signal = typeof options === "object" ? options.signal : undefined;

        if (signal?.aborted === true) return;
        const key = listenerKey(name, type, listener, options);

        if (listened.has(key)) return;
        const release = take(`${name} listener`, type);
        const once = typeof options === "object" && options.once === true;
        const capture = typeof options === "object" && options.capture === true;
        const drop = (): void => {
          if (listened.get(key) !== drop) return;
          release();
          listened.delete(key);
          signal?.removeEventListener("abort", drop);
          if (once) remove(type, drop, { capture });
        };

        listened.set(key, drop);
        signal?.addEventListener("abort", drop, { once: true });
        if (once) add(type, drop, { once: true, capture });
      },
    );
    replace(
      target,
      "removeEventListener",
      (
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | EventListenerOptions,
      ) => {
        remove(type, listener, options);
        if (listener === null) return;
        listened.get(listenerKey(name, type, listener, options))?.();
      },
    );
  };

  trackListeners(typeof window === "undefined" ? undefined : window, "window");
  trackListeners(typeof document === "undefined" ? undefined : document, "document");

  const watchObserver = (name: "ResizeObserver" | "IntersectionObserver" | "MutationObserver") => {
    const Original = (host as Record<string, unknown>)[name];

    if (typeof Original !== "function") return;
    const Base = Original as new (...args: never[]) => {
      observe(target: Node, options?: unknown): void;
      unobserve?(target: Node): void;
      disconnect(): void;
    };
    const watched = new Map<object, { readonly observers: Set<object>; release: Release }>();

    class Tracked extends Base {
      override observe(target: Node, options?: unknown): void {
        super.observe(target, options);
        const entry = watched.get(this) ?? {
          observers: new Set<object>(),
          release: take(name, "observing"),
        };

        entry.observers.add(target);
        watched.set(this, entry);
      }

      override unobserve(target: Node): void {
        super.unobserve?.(target);
        const entry = watched.get(this);

        entry?.observers.delete(target);
        if (entry !== undefined && entry.observers.size === 0) {
          entry.release();
          watched.delete(this);
        }
      }

      override disconnect(): void {
        super.disconnect();
        watched.get(this)?.release();
        watched.delete(this);
      }
    }

    replace(host as Record<string, unknown>, name, Tracked);
  };

  watchObserver("ResizeObserver");
  watchObserver("IntersectionObserver");
  watchObserver("MutationObserver");

  const gauges: { kind: string; read: () => number; base: number; stack: string }[] = [];

  const outside = (): Held[] => [
    ...[...live].flatMap(([token, held]) => (baseline.has(token) ? [] : [held])),
    ...gauges.flatMap(({ kind, read, base, stack }) => {
      const more = read() - base;

      return more > 0 ? [{ kind, detail: `${String(more)} more than at the start`, stack }] : [];
    }),
  ];

  return {
    held: outside,
    expectBalanced() {
      const left = outside();

      if (left.length === 0) return;
      throw new Error(
        `${String(left.length)} resource${left.length === 1 ? "" : "s"} still held:\n${left
          .map((held) => `- ${held.kind} (${held.detail}), taken at:\n${held.stack}`)
          .join("\n")}`,
      );
    },
    rebase() {
      baseline = new Set(live.keys());
      for (const gauge of gauges) gauge.base = gauge.read();
    },
    gauge(kind, read) {
      gauges.push({ kind, read, base: read(), stack: takenAt() });
    },
    watching(connection) {
      const watch = connection.watch.bind(connection) as (
        ...args: unknown[]
      ) => AsyncIterable<unknown>;
      const counted = (...args: unknown[]): AsyncIterable<unknown> => {
        const release = take("watch", String(args[0]));
        const iterator = watch(...args)[Symbol.asyncIterator]();
        let open = true;
        const end = (): void => {
          if (!open) return;
          open = false;
          release();
        };

        return {
          [Symbol.asyncIterator]: () => ({
            async next() {
              try {
                const step = await iterator.next();

                if (step.done === true) end();

                return step;
              } catch (cause: unknown) {
                end();
                throw cause;
              }
            },
            async return(value?: unknown) {
              end();

              return (await iterator.return?.(value)) ?? { done: true, value };
            },
            async throw(cause?: unknown) {
              end();

              return (await iterator.throw?.(cause)) ?? { done: true, value: undefined };
            },
          }),
        };
      };

      return new Proxy(connection, {
        get: (target, property) =>
          property === "watch" ? counted : target[property as keyof typeof target],
      });
    },
    restore() {
      for (const put of undo.splice(0).toReversed()) put();
    },
  };
}
