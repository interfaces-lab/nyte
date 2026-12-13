import type { Api, Model, Wire } from "../types.ts";
import { anthropicWire } from "./anthropic.ts";
import { completionsWire } from "./completions.ts";
import { responsesWire } from "./responses.ts";

/** Every wire format the engine speaks, by its name. A model in another format can't be called. */
export function wires(
  fetcher: typeof fetch,
  options: { readonly bearer: (model: Model) => boolean },
): Readonly<Record<Api, Wire>> {
  return {
    "anthropic-messages": anthropicWire(fetcher, options),
    "openai-responses": responsesWire(fetcher),
    "openai-completions": completionsWire(fetcher),
  };
}
