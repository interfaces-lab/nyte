// Stands in for the socket. A scene gives each method's answer: a value, or a list of { when, value } to pick by
// its params. A method with no answer never settles, as on a slow server.
import type { Connection } from "@nyte-ai/sdk/connect";

export * from "@nyte-ai/sdk/connect";

type Answers = Readonly<Record<string, unknown>>;

declare global {
  interface Window {
    nyteScene?: { readonly watch: Answers; readonly call: Answers; readonly state?: unknown };
  }
}

const scene = window.nyteScene ?? { watch: {}, call: {} };
const quiet = () => () => undefined;

function answer(answers: Answers, method: string, params: Record<string, unknown>): unknown {
  const found = answers[method];
  if (!Array.isArray(found) || !found.every((one) => "when" in one)) return found;

  return found.find((one: { when: Record<string, unknown> }) =>
    Object.entries(one.when).every(([key, value]) => params[key] === value),
  )?.value;
}

const state = scene.state ?? {
  kind: "open",
  server: { id: "server", name: "Studio", version: "0.4.4", build: "1", schema: "s" },
  fit: "fits",
};

export const open = (): Connection =>
  ({
    state: { get: () => state, subscribe: quiet },
    retry: { get: () => undefined, subscribe: quiet },
    outbox: { list: () => [], get: () => [], subscribe: quiet },
    supports: () => true,
    wake: () => undefined,
    resume: () => undefined,
    close: () => undefined,
    call: (method: string, params: Record<string, unknown> = {}) => {
      const value = answer(scene.call, method, params);
      if (value === undefined) {
        console.info(`no answer: ${method} ${JSON.stringify(params)}`);
        return new Promise(() => undefined);
      }
      return typeof value === "object" && value !== null && "error" in value
        ? Promise.reject(new Error(String(value.error)))
        : Promise.resolve(value);
    },
    async *watch(method: string, params: Record<string, unknown> = {}) {
      const value = answer(scene.watch, method, params);
      if (value === undefined) console.info(`no stream: ${method} ${JSON.stringify(params)}`);
      else yield value;
      await new Promise(() => undefined);
    },
  }) as unknown as Connection;
