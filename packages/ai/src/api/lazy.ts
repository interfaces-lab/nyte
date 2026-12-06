import type { AssistantMessage, Model } from "../types.ts";
import { AssistantMessageEventStream } from "../utils/event-stream.ts";
import { emptyAssistantOutput } from "./assistant-stream.ts";

export function lazyStream(
  model: Model,
  setup: () => Promise<AssistantMessageEventStream>,
): AssistantMessageEventStream {
  const outer = new AssistantMessageEventStream();

  setup()
    .then(async (inner) => {
      for await (const event of inner) outer.push(event);
      outer.end(await inner.result());
    })
    .catch((cause: unknown) => {
      const message: AssistantMessage = {
        ...emptyAssistantOutput(model),
        stopReason: "error",
        errorMessage: cause instanceof Error ? cause.message : String(cause),
      };

      outer.push({ type: "error", reason: "error", error: message });
      outer.end(message);
    });

  return outer;
}
