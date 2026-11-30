import { isJsonObject } from "@nyte-ai/schema";
import type {
  CommitId,
  ContextOccupancy,
  Configuration,
  HeadName,
  Json,
  MessageSource,
  ModelRef,
  PromptOverride,
  RunId,
  Position,
  RunView,
  SessionId,
  ToolPartState,
  Transcript,
  Usage,
  UserContent,
} from "@nyte-ai/schema";
import type {
  AssistantMessage,
  ImageContent,
  Message,
  SystemMessage,
  TextContent,
  ThinkingContent,
  ToolResultMessage,
  UserMessage,
} from "@nyte-ai/schema/model";
import type { Models, ProviderHeadRequest } from "@nyte-ai/ai";
import { estimateContextTokens, estimateTextTokens } from "@nyte-ai/ai/utils/estimate";
import { INDEX } from "../contract/fold.ts";
import { LOCAL } from "../contract/host.ts";
import type { Kernel, PluginRuntime, ToolSource } from "../contract/kernel.ts";
import { branchSummary, compaction, text, thinking, tool } from "../contract/parts.ts";
import { decodeRunRecord } from "../contract/records.ts";
import type { CommitRecord, PartRecord } from "../contract/records.ts";
import { walkCommitPath } from "../fold/paths.ts";
import { withFold } from "../watch/reads.ts";
import { fileContent, userContent } from "./user-content.ts";
import { THOUGHTS } from "./open-parts.ts";
import { runRef } from "../store/refs.ts";
import { load, readPositionCommit, readTip, requireSession, START } from "../store/session.ts";
import { check } from "../util/json-schema.ts";
import { scanResources } from "../extend/resources.ts";
import { projectSections } from "./project-prompt.ts";
import { resolveSections, settleSystemPrompt, systemSections } from "./prompt-sections.ts";
import { hiddenOwners } from "./capabilities.ts";
import { offeredTools, toolSource } from "../extend/registry.ts";

interface Step {
  readonly commit: CommitId;
  readonly record: CommitRecord;
  readonly part: PartRecord | null;
  readonly created: number;
  readonly model: ModelRef | null;
}

interface Group {
  readonly commit: CommitId;
  readonly run: RunId | null;
  readonly attempt: string | null;
  cut: boolean;
  readonly model: ModelRef | null;
  readonly at: number;
  response: string | null;
  readonly content: AssistantMessage["content"];
  readonly calls: {
    readonly created: number;
    readonly content: AssistantMessage["content"];
    readonly commit: CommitId;
    readonly at: number;
    readonly id: string;
    readonly state: Settled;
  }[];
}

type Settled = Extract<ToolPartState, { readonly phase: "settled" }>;

const SUMMARISED =
  "The earlier conversation was summarised to fit the context window. The summary:";

const ABANDONED =
  "The conversation moved back to an earlier point, abandoning a path. What that path did:";

const CONTINUE =
  "The previous response was interrupted. Continue from where you left off without repeating completed content.";

const projections = new WeakMap<object, CommitId>();

const summaries = new WeakSet<Message>();

interface Projection {
  readonly run: RunId | null;
  readonly content: AssistantMessage["content"];
  readonly call: Settled | null;
  readonly response: string | null;
  readonly attempt: string | null;
}

const settledProjections = new WeakMap<PartRecord, Projection>();

export function projectedCommit(message: Message): CommitId | null {
  return projections.get(message) ?? null;
}

export function projectsSummary(message: Message): boolean {
  return summaries.has(message);
}

export async function requestBody(
  kernel: Kernel,
  models: Models,
  runtime: PluginRuntime,
  input: {
    readonly session: SessionId;
    readonly head: HeadName;
    readonly run: RunView | null;
    readonly configuration: Configuration;
  },
): Promise<{
  readonly transcript: Transcript;
  readonly source: ToolSource;
  readonly history: ProviderHeadRequest["history"];
}> {
  const { session, head, configuration } = input;
  const run = input.run?.id ?? null;
  const where = { session, head, run, principal: LOCAL };

  const agent =
    configuration.agent === null
      ? undefined
      : runtime.registries.agents.list().find((entry) => entry.id === configuration.agent);

  const steps = await readSteps(kernel, session, head, run);

  const messages = await buildContext(kernel, models, runtime, {
    ...input,
    run,
    steps,
    agent: agent?.prompt ?? null,
  });

  const source = toolSource(runtime);
  const named = agent?.tools;
  const hidden = await hiddenOwners(kernel, session, run);
  const loads = await readLoads(steps, source);
  const loaded = new Set([...loads.values()].flat());

  const tools = await offeredTools(
    runtime,
    source
      .list()
      .filter(
        (info) =>
          (info.exposure === "model" ||
            info.exposure === "model-only" ||
            (info.exposure !== "hidden" && loaded.has(info.name))) &&
          (named === undefined || named.includes(info.name)) &&
          (info.owner === null || !hidden.has(info.owner)),
      ),
    where,
  );

  const declared = new Set(tools.map((info) => info.name));
  const found = await requireSession(kernel.store, session);
  const tip = await readTip(kernel.store, session, head);
  const position: Position = tip.id === null ? { kind: "start" } : { kind: "commit", id: tip.id };
  const inputs = await Promise.all(
    steps.flatMap((step) => {
      const body = step.record.body;
      if (body.kind !== "user") return [];
      return [
        userContent(kernel, body.content, true).then((content) => ({
          commit: step.commit,
          message: body.message,
          source: body.source,
          projection: { role: "user" as const, content, timestamp: step.record.at },
        })),
      ];
    }),
  );

  return {
    transcript: {
      messages:
        loads.size === 0
          ? messages
          : messages.map((message) => markLoads(message, loads, declared)),
      tools,
    },
    source,
    history: {
      epoch: found.record.heads.find((entry) => entry.name === head)?.historyEpoch ?? 0,
      tip: position,
      inputs,
    },
  };
}

export async function loadedTools(
  kernel: Kernel,
  source: ToolSource,
  where: { readonly session: SessionId; readonly head: HeadName; readonly run: RunId | null },
): Promise<readonly string[]> {
  const loads = await readLoads(
    await readSteps(kernel, where.session, where.head, where.run),
    source,
  );

  return [...new Set([...loads.values()].flat())];
}

async function readLoads(
  steps: readonly Step[],
  source: ToolSource,
): Promise<ReadonlyMap<CommitId, readonly string[]>> {
  const loads = await Promise.all(
    steps.flatMap((step) => (step.part?.partKind === "tool" ? [readLoad(step, source)] : [])),
  );

  return new Map(loads.flat());
}

async function readLoad(
  step: Step,
  source: ToolSource,
): Promise<readonly (readonly [CommitId, readonly string[]])[]> {
  const state = step.part?.partKind === "tool" ? step.part.state : null;

  if (!isJsonObject(state) || typeof state.name !== "string") return [];
  const definition = source.get(state.name)?.definition;

  if (definition?.loads === undefined || definition.output === undefined) return [];
  const checked = await check(tool.state, state);

  if (
    checked.kind === "invalid" ||
    checked.value.phase !== "settled" ||
    checked.value.outcome.kind !== "ok"
  ) {
    return [];
  }
  const output = await check(definition.output, checked.value.outcome.output);

  return output.kind === "invalid" ? [] : [[step.commit, definition.loads(output.value)]];
}

function markLoads(
  message: Message,
  loads: ReadonlyMap<CommitId, readonly string[]>,
  declared: ReadonlySet<string>,
): Message {
  const commit = projections.get(message);

  if (message.role !== "toolResult" || commit === undefined) return message;
  const names = (loads.get(commit) ?? []).filter((name) => declared.has(name));

  if (names.length === 0) return message;
  const marked: ToolResultMessage = { ...message, addedToolNames: names };
  projections.set(marked, commit);

  return marked;
}

export function estimateTranscriptTokens(transcript: Transcript): number {
  const estimate = estimateContextTokens(transcript.messages);

  if (estimate.lastUsageIndex !== null) return estimate.tokens;

  return transcript.tools.reduce(
    (sum, info) =>
      sum +
      estimateTextTokens(info.name) +
      estimateTextTokens(info.description) +
      estimateTextTokens(JSON.stringify(info.parameters)),
    estimate.tokens,
  );
}

async function buildContext(
  kernel: Kernel,
  models: Models,
  runtime: PluginRuntime,
  input: {
    readonly session: SessionId;
    readonly head: HeadName;
    readonly run: RunId | null;
    readonly configuration: Configuration;
    readonly steps: readonly Step[];
    readonly agent: PromptOverride | null;
  },
): Promise<readonly Message[]> {
  const { session, configuration } = input;
  const found = await requireSession(kernel.store, session);

  const resources = await scanResources(kernel, session);
  const model = models.getModel(configuration.model.provider, configuration.model.id);
  const compactions = readCompactions(input.steps);

  const resolved = await resolveSections(runtime, configuration.model);

  const prompt = await settleSystemPrompt(kernel, {
    session,
    head: input.head,
    run: input.run,
    sections: systemSections(found.record.prompt, input.agent, resources.prompt, [
      ...resolved.system,
      ...(await projectSections(kernel, found.record, resources)),
    ]),
    reminders: resolved.reminders,
    commits: input.steps.map((step) => step.commit),
    compacted: compactions.removed,
    folds: !takesSystemUpdates(model),
  });

  const ended = found.record.heads.find((entry) => entry.name === input.head);
  const lastRun = ended?.lastRun ?? null;

  const live =
    input.run === null
      ? null
      : await load(
          kernel.store,
          await kernel.store.refs.get(runRef(session, input.run)),
          decodeRunRecord,
        );

  const responses = new Map<RunId, Usage>();
  const occupancies = new Map<RunId, ContextOccupancy>();
  if (lastRun !== null && ended?.contextOccupancy !== undefined) {
    occupancies.set(lastRun.id, ended.contextOccupancy);
  }

  if (live?.record.contextOccupancy !== undefined) {
    occupancies.set(live.record.view.id, live.record.contextOccupancy);
  }

  if (lastRun !== null && ended?.response !== undefined) responses.set(lastRun.id, ended.response);

  if (live?.record.response !== undefined) responses.set(live.record.view.id, live.record.response);

  const messages = await conversation(kernel, models, {
    steps: input.steps,
    compactions,
    updates: prompt.updates,
    reminders: prompt.reminders,
    run: input.run,
    images: model?.input.includes("image") === true,
    responses,
    occupancies,
  });

  return prompt.head === null ? messages : [prompt.head, ...messages];
}

function readSteps(
  kernel: Kernel,
  session: SessionId,
  head: HeadName,
  run: RunId | null,
): Promise<readonly Step[]> {
  return withFold(kernel, session, (state): readonly Step[] => {
    const index = state[INDEX];
    const created = index.created.at;

    const path = walkCommitPath(
      state.commits,
      readPositionCommit(state.heads.get(head)?.info.tip ?? START),
    );

    const settled = [...new Set(run === null ? [] : index.byRun.get(run))]
      .flatMap((id) => {
        const part = state.parts.get(id);

        return part?.run === run && part.status.kind === "settled"
          ? [{ commit: part.status.commit, created: created.get(id) ?? -1 }]
          : [];
      })
      .toSorted((left, right) => left.created - right.created);

    const off = findOffPath(
      path,
      settled.map((entry) => entry.commit),
    );

    const later = settled.flatMap((entry) => (off.has(entry.commit) ? [entry.commit] : []));

    return [...path, ...later].flatMap((commit): readonly Step[] => {
      const record = state.commits.get(commit);

      if (record === undefined) return [];
      const body = record.body;
      const part = body.kind === "user" ? null : (state.parts.get(body.part) ?? null);

      return [
        {
          commit,
          record,
          part,
          created: body.kind === "user" ? -1 : (created.get(body.part) ?? -1),
          model: part?.model ?? null,
        },
      ];
    });
  });
}

function findOffPath(
  path: readonly CommitId[],
  commits: readonly CommitId[],
): ReadonlySet<CommitId> {
  const missing = new Set(commits);

  for (let at = path.length - 1; at >= 0 && missing.size > 0; at -= 1) {
    const commit = path[at];

    if (commit !== undefined) missing.delete(commit);
  }

  return missing;
}

function readCompactions(steps: readonly Step[]): {
  readonly removed: ReadonlySet<CommitId>;
  readonly anchors: ReadonlyMap<CommitId, readonly Step[]>;
} {
  const removed = new Set<CommitId>();
  const anchors = new Map<CommitId, Step[]>();

  for (const step of [...steps].reverse()) {
    const body = step.record.body;

    if (body.kind !== "compaction") continue;
    const replaced = removed.has(step.commit);

    for (const commit of body.replaces) removed.add(commit);

    if (replaced) continue;

    const anchor =
      steps.find((other) => body.replaces.includes(other.commit))?.commit ?? step.commit;

    anchors.set(anchor, [step, ...(anchors.get(anchor) ?? [])]);
  }

  return { removed, anchors };
}

async function conversation(
  kernel: Kernel,
  models: Models,
  input: {
    readonly steps: readonly Step[];
    readonly compactions: ReturnType<typeof readCompactions>;
    readonly updates: ReadonlyMap<CommitId, readonly SystemMessage[]>;
    readonly reminders: ReadonlyMap<CommitId, readonly UserMessage[]>;
    readonly run: RunId | null;
    readonly images: boolean;
    readonly responses: ReadonlyMap<RunId, Usage>;
    readonly occupancies: ReadonlyMap<RunId, ContextOccupancy>;
  },
): Promise<Message[]> {
  const steps = input.steps;
  const removed = input.compactions.removed;
  const anchors = input.compactions.anchors;
  const messages: Message[] = [];
  const queued: Message[] = [];

  const release = (): void => {
    if (queued.length > 0) messages.push(...queued.splice(0));
  };
  let group: Group | null = null;

  const openGroup = (): Group | null => group;
  const answers: { readonly at: number; readonly run: RunId | null }[] = [];
  const identities = new Map<string, ModelIdentity>();

  const identify = (ref: ModelRef | null): ModelIdentity => {
    const key = ref === null ? "" : `${ref.provider}\u0000${ref.id}`;
    const known = identities.get(key);

    if (known !== undefined) return known;
    const identity = resolveModelIdentity(models, ref);
    identities.set(key, identity);

    return identity;
  };

  const push = (message: Message, commit: CommitId): void => {
    projections.set(message, commit);
    messages.push(message);
  };

  const flush = async (): Promise<void> => {
    const current = group;
    group = null;

    if (current === null) return;
    const ordered = current.calls.toSorted((left, right) => left.created - right.created);
    const content = [...current.content, ...ordered.flatMap((call) => call.content)];

    if (content.length > 0) {
      const identity = identify(current.model);
      answers.push({ at: messages.length, run: current.run });

      push(
        {
          role: "assistant",
          content,
          api: identity.api,
          provider: identity.provider,
          model: identity.model,
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: ordered.length > 0 ? "toolUse" : "stop",
          timestamp: current.at,
        },
        current.commit,
      );
    }

    for (const call of ordered) {
      push(await toolResult(kernel, call.id, call.state, call.at, input.images), call.commit);
    }

    release();
  };

  const continueAfter = (cut: Group): void =>
    push({ role: "user", content: CONTINUE, timestamp: cut.at }, cut.commit);

  const calls = new Set<string>(
    steps.flatMap((step) => (step.part?.partKind === "tool" ? [step.part.id] : [])),
  );

  const visit = async (step: Step): Promise<void> => {
    for (const compacted of anchors.get(step.commit) ?? []) {
      await flush();
      const summary = await readCompactionSummary(compacted);

      if (summary === null) continue;
      const message: Message = { role: "user", content: summary, timestamp: compacted.record.at };
      summaries.add(message);
      push(message, compacted.commit);
    }

    const body = step.record.body;

    if (removed.has(step.commit) || body.kind === "compaction") return;

    if (body.kind === "user") {
      await flush();
      push(
        {
          role: "user",
          content: await userContent(
            kernel,
            reportContent(body.source, body.content),
            input.images,
          ),
          timestamp: step.record.at,
        },
        step.commit,
      );
      return;
    }

    const part = step.part;

    if (part === null) return;

    if (
      part.partKind === "tool" &&
      [...part.id.matchAll(/:/g)].some((colon) => calls.has(part.id.slice(0, colon.index)))
    ) {
      return;
    }

    if (part.partKind === "text" || part.partKind === "thinking" || part.partKind === "tool") {
      const cached = settledProjections.get(part);

      const { content, call, response, attempt } =
        cached?.run === step.record.run ? cached : await projectPart(part, step.record.run);

      const cut =
        group !== null &&
        group.run === step.record.run &&
        group.calls.length === 0 &&
        group.attempt !== null &&
        attempt !== group.attempt &&
        (attempt !== null || group.cut)
          ? group
          : null;

      if (
        group !== null &&
        (cut !== null ||
          group.run !== step.record.run ||
          (call === null && group.calls.length > 0) ||
          (call !== null && group.response !== null && response !== group.response))
      ) {
        await flush();
      }

      if (cut !== null) continueAfter(cut);

      if (content.length === 0) return;

      group ??= {
        commit: step.commit,
        run: step.record.run,
        attempt,
        cut: false,
        model: step.model,
        at: step.record.at,
        response: null,
        content: [],
        calls: [],
      };

      if (call === null) {
        group.content.push(...copyBlocks(content));
        group.cut ||= body.kind === "part" && body.cut === true;

        return;
      }

      group.response = response;
      group.calls.push({
        created: step.created,
        content: copyBlocks(content),
        commit: step.commit,
        at: step.record.at,
        id: providerCallId(call.call, step.record.run),
        state: call,
      });
      return;
    }

    await flush();
    const note = await renderPartFallback(kernel, part);

    if (note !== null) {
      push({ role: "user", content: note, timestamp: step.record.at }, step.commit);
    }
  };

  for (const step of steps) {
    if (openGroup() === null) release();
    await visit(step);
    queued.push(
      ...(input.updates.get(step.commit) ?? []),
      ...(input.reminders.get(step.commit) ?? []),
    );

    if (openGroup() === null) release();
  }

  const trailing = openGroup();
  await flush();
  release();

  if (
    trailing !== null &&
    input.run !== null &&
    trailing.run === input.run &&
    trailing.calls.length === 0
  ) {
    continueAfter(trailing);
  }

  const answered = answers.at(-1);

  if (answered === undefined || answered.run === null) return messages;
  const usage = input.responses.get(answered.run);
  const last = messages[answered.at];

  if (usage === undefined || last?.role !== "assistant") return messages;
  const anchored: AssistantMessage = {
    ...last,
    usage: modelUsage(usage),
    contextOccupancy: input.occupancies.get(answered.run),
  };
  const commit = projections.get(last);

  if (commit !== undefined) projections.set(anchored, commit);

  return messages.with(answered.at, anchored);
}

async function projectPart(part: PartRecord, run: RunId | null): Promise<Projection> {
  const blocks = await assistantBlocks(part, run);
  const call = blocks.call;

  const projection: Projection = {
    run,
    content: blocks.content,
    call,
    response: call === null ? null : parseResponseIndex(call.call, run),
    attempt: call === null ? parseAttempt(part.id, run) : null,
  };

  if (part.status.kind === "settled") settledProjections.set(part, projection);

  return projection;
}

function copyBlocks(content: AssistantMessage["content"]): AssistantMessage["content"] {
  return content.map((block) =>
    block.type === "toolCall" ? { ...block, arguments: { ...block.arguments } } : { ...block },
  );
}

async function assistantBlocks(
  part: PartRecord,
  run: RunId | null,
): Promise<{
  readonly content: AssistantMessage["content"];
  readonly call: Settled | null;
}> {
  if (part.partKind === "text") {
    const checked = await check(text.state, part.state);

    if (checked.kind === "invalid" || checked.value.markdown === "") {
      return { content: [], call: null };
    }
    const signature = checked.value.signature;

    return {
      content: [
        {
          type: "text",
          text: checked.value.markdown,
          ...(typeof signature === "string" ? { textSignature: signature } : {}),
        },
      ],
      call: null,
    };
  }

  if (part.partKind === "thinking") {
    const checked = await check(thinking.state, part.state);

    return checked.kind === "invalid"
      ? { content: [], call: null }
      : {
          content: reconstructThinkingContent(checked.value.markdown, checked.value.signature),
          call: null,
        };
  }

  const checked = await check(tool.state, part.state);

  if (checked.kind === "invalid" || checked.value.phase !== "settled") {
    return { content: [], call: null };
  }
  const settled = checked.value;

  return {
    content: [
      {
        type: "toolCall",
        id: providerCallId(settled.call, run),
        name: settled.name,
        arguments: isJsonObject(settled.args) ? { ...settled.args } : {},
      },
    ],
    call: settled,
  };
}

function modelUsage(usage: Usage): AssistantMessage["usage"] {
  return {
    input: usage.input,
    output: usage.output,
    cacheRead: usage.cacheRead,
    cacheWrite: usage.cacheWrite,
    totalTokens: usage.total,
    cost: { ...usage.cost },
  };
}

function reconstructThinkingContent(markdown: string, signature: Json | null): ThinkingContent[] {
  if (
    !Array.isArray(signature) ||
    !signature.every(
      (thought) =>
        isJsonObject(thought) &&
        typeof thought.length === "number" &&
        (thought.signature === null || typeof thought.signature === "string"),
    )
  ) {
    return markdown === "" ? [] : [{ type: "thinking", thinking: markdown }];
  }

  let offset = 0;

  return signature.flatMap((thought): ThinkingContent[] => {
    if (!isJsonObject(thought) || typeof thought.length !== "number") return [];
    const content = markdown.slice(offset, offset + thought.length);
    offset += thought.length + THOUGHTS.length;

    return [
      {
        type: "thinking",
        thinking: content,
        ...(typeof thought.signature === "string" ? { thinkingSignature: thought.signature } : {}),
        ...(thought.redacted === true ? { redacted: true } : {}),
      },
    ];
  });
}

async function readCompactionSummary(step: Step): Promise<string | null> {
  if (step.part === null) return null;
  const checked = await check(compaction.state, step.part.state);

  if (checked.kind === "invalid" || checked.value.summary === null) return null;

  return `${SUMMARISED}\n\n${checked.value.summary}`;
}

async function renderPartFallback(kernel: Kernel, part: PartRecord): Promise<string | null> {
  if (part.partKind === branchSummary.kind) {
    const checked = await check(branchSummary.state, part.state);

    return checked.kind === "invalid" ? null : `${ABANDONED}\n\n${checked.value.markdown}`;
  }

  const definition = kernel.partDefinitions.get(part.partKind)?.definition;

  return definition === undefined ? null : definition.fallback(part.state, { id: part.id });
}

async function toolResult(
  kernel: Kernel,
  id: string,
  state: Settled,
  at: number,
  images: boolean,
): Promise<ToolResultMessage> {
  const outcome = state.outcome;

  const result = (
    content: (TextContent | ImageContent)[],
    isError: boolean,
  ): ToolResultMessage => ({
    role: "toolResult",
    toolCallId: id,
    toolName: state.name,
    content,
    isError,
    timestamp: at,
  });

  const said = (words: string): ToolResultMessage => result([{ type: "text", text: words }], true);

  switch (outcome.kind) {
    case "ok": {
      const content = (
        await Promise.all(
          outcome.content.map((item): Promise<readonly (TextContent | ImageContent)[]> =>
            item.kind === "text"
              ? Promise.resolve([{ type: "text", text: item.text }])
              : fileContent(kernel, item, images),
          ),
        )
      ).flat();

      return result(
        content.length > 0
          ? content
          : [
              {
                type: "text",
                text: outcome.output === null ? "(no output)" : JSON.stringify(outcome.output),
              },
            ],
        false,
      );
    }

    case "failed":
      return said(`The tool failed: ${outcome.message}`);
    case "interrupted":
      return said("The tool call was interrupted before it finished and may have partly run.");
    case "rejected":
      return said(`The tool call was rejected: ${outcome.reason}`);
    case "stopped":
      return said("The tool call was stopped before it finished.");
  }
}

function reportContent(source: MessageSource, content: UserContent): UserContent {
  if (source.kind !== "child") return content;
  const title = `Subagent ${source.session} ${source.end}:`;

  if (typeof content !== "string") return [{ kind: "text", text: title }, ...content];

  return content === "" ? title : `${title}\n\n${content}`;
}

function parseAttempt(part: string, run: RunId | null): string | null {
  if (run === null || !part.startsWith(`${run}:`)) return null;

  return /^a(\d+):/.exec(part.slice(run.length + 1))?.[1] ?? null;
}

function parseResponseIndex(call: string, run: RunId | null): string | null {
  if (run === null || !call.startsWith(`${run}:`)) return null;

  return /^(\d+):/.exec(call.slice(run.length + 1))?.[1] ?? null;
}

function providerCallId(call: string, run: RunId | null): string {
  if (run === null || !call.startsWith(`${run}:`)) return call;
  const rest = call.slice(run.length + 1);
  const counted = /^\d+:/.exec(rest);

  return counted === null ? rest : rest.slice(counted[0].length);
}

function takesSystemUpdates(model: ReturnType<Models["getModel"]>): boolean {
  const compat = model?.compat;

  return (
    compat !== undefined &&
    "supportsMidConvoSystemMessages" in compat &&
    compat.supportsMidConvoSystemMessages === true
  );
}

type ModelIdentity = ReturnType<typeof resolveModelIdentity>;

function resolveModelIdentity(models: Models, ref: ModelRef | null) {
  const model = ref === null ? undefined : models.getModel(ref.provider, ref.id);

  if (model !== undefined) {
    return { api: model.api, provider: model.provider, model: model.variant?.base ?? model.id };
  }

  return { api: "unknown", provider: ref?.provider ?? "unknown", model: ref?.id ?? "unknown" };
}
