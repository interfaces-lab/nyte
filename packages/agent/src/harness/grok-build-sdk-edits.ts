import { registerHooks } from "node:module";

interface Edit {
  readonly what: string;
  readonly after: string;
  readonly add: string;
}

/** The `@cursor/sdk` version the edits are written for. */
export const SDK_VERSION = "1.7.0";

const HEARD = "nyte.grok-build.subagent";
const CHUNK = "/@cursor/sdk/dist/cjs/858.js";
const TELL = `globalThis[Symbol.for("${HEARD}")]`;

// WARNING: each `after` is minified text of @cursor/sdk 1.7.0, whose names (`eG`, `r`, `t`, `n`, `e`, `o`) the added code uses. Check both against the new build when SDK_VERSION changes.
const EDITS: readonly Edit[] = [
  {
    what: "what a subagent writes",
    after: '"partialToolCall"!==r.message.case||this.onInteractionUpdate?.(t,r)',
    add: `,(()=>{try{const h=${TELL},u=h&&eG(r,t);u&&h({type:"tool-call-delta",callId:n.toolCallId,agentId:t,taskUpdate:u})}catch{}})()`,
  },
  {
    what: "when a background subagent ends",
    after: "this.backgroundRuns.delete(e),this.enqueueChildCompletion(e,o,t)",
    add: `,(()=>{try{${TELL}?.({type:"task-ended",callId:this.sessions.get(e)?.toolCallId,agentId:e,..."completed"===t.status?{}:{error:"error"===t.status?String(t.error):"It was stopped."}})}catch{}})()`,
  },
];

/**
 * Has `@cursor/sdk` tell what its Task subagents write and when a background one ends, which it
 * keeps from `onDelta`. `heard` gets each as a session update: a `tool-call-delta` with the
 * subagent's own update, or a `task-ended`. Call it before the SDK loads.
 */
export function hearSubagents(heard: (update: object) => void, log: (line: string) => void): void {
  Object.defineProperty(globalThis, Symbol.for(HEARD), { value: heard });
  registerHooks({
    load(url, context, nextLoad) {
      const loaded = nextLoad(url, context);

      if (!url.endsWith(CHUNK) || typeof loaded.source !== "string") return loaded;
      const { source, missed } = editSdk(loaded.source);

      for (const what of missed) {
        log(`This @cursor/sdk isn't the ${SDK_VERSION} Nyte knows, so ${what} isn't shown.`);
      }

      return { ...loaded, source };
    },
  });
}

/** Adds each edit after the one place its text stands in `source`, and names the edits that found no such place. */
export function editSdk(source: string): { readonly source: string; readonly missed: string[] } {
  const missed: string[] = [];
  let edited = source;

  for (const { what, after, add } of EDITS) {
    const at = edited.indexOf(after);

    if (at < 0 || edited.includes(after, at + 1)) missed.push(what);
    else edited = edited.slice(0, at + after.length) + add + edited.slice(at + after.length);
  }

  return { source: edited, missed };
}
