import { asId, SdkError } from "@nyte-ai/schema";
import type { EnvironmentIdentity } from "@nyte-ai/schema";
import { closable } from "@nyte-ai/core";
import type { EnvironmentProvider, ExecutionEnv, FileBatch, FilesApi } from "@nyte-ai/core";

const CHAT_ONLY: EnvironmentIdentity = asId<"environment-identity">("chat-only");

export function chatOnlyProvider(): EnvironmentProvider {
  const env: ExecutionEnv = {
    identity: CHAT_ONLY,
    cwd: "/",
    files: chatOnlyFiles(),
    async exec() {
      throw new SdkError("unavailable", "A chat-only workspace runs no processes.");
    },
    close: async () => undefined,
  };

  return {
    kind: "chat-only",
    inspect: async () => ({
      identity: CHAT_ONLY,
      availability: { kind: "available" },
      projectSources: [],
    }),
    attach: async () => env,
  };
}

function chatOnlyFiles(): FilesApi {
  const refuse = async (): Promise<never> => {
    throw new SdkError("unavailable", "A chat-only workspace has no files to change.");
  };

  const plan: FileBatch = {
    put: () => plan,
    remove: () => plan,
    move: () => plan,
    copy: () => plan,
    mkdir: () => plan,
    apply: refuse,
  };

  return {
    read: async (path) => ({ kind: "missing", path }),
    async bytes(path) {
      throw new SdkError("unknown", `No file is at ${path}.`);
    },
    stat: async () => null,
    write: refuse,
    remove: refuse,
    move: refuse,
    copy: refuse,
    mkdir: refuse,
    trash: refuse,
    restore: refuse,
    batch: () => plan,
    format: async () => ({ kind: "unavailable", reason: "unsupported" }),
    async *scan() {
      yield { kind: "complete" };
    },
    find: async () => [],
    async *search() {
      yield { kind: "complete" };
    },
    watch: () =>
      closable(() => ({
        pull: () => new Promise<never>(() => undefined),
        close: () => undefined,
      })),
    upload: refuse,
  };
}
