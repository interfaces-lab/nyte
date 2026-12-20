import type {
  CanvasDraftView,
  CanvasView,
  ChatsLive,
  ChatsRunView,
  ChatsTurn,
  IdEntry,
  IdRun,
} from "@nyte-ai/sdk/server";
import { clippedTexts, transcriptTurns } from "@nyte-ai/sdk/view";
import type { ClippedText, TranscriptInput, TurnSteps, TurnView } from "@nyte-ai/sdk/view";

interface ViewInputs {
  readonly run: ChatsRunView | undefined;
  readonly feed: TurnSteps | undefined;
  readonly before: IdRun | undefined;
  readonly after: IdRun | undefined;
  readonly live: ChatsLive | undefined;
  readonly drafts: ReadonlyMap<string, CanvasDraftView> | undefined;
  readonly canvases: ReadonlyMap<string, CanvasView> | undefined;
  readonly whole: ReadonlyMap<string, string> | undefined;
}

const views = new WeakMap<ChatsTurn, { readonly view: TurnView; readonly inputs: ViewInputs }>();

const clipped = new WeakMap<
  ChatsTurn,
  { readonly texts: readonly ClippedText[]; readonly feed: TurnSteps | undefined }
>();

function sameEntries<V>(
  a: ReadonlyMap<string, V> | undefined,
  b: ReadonlyMap<string, V> | undefined,
): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.size !== b.size) return false;
  for (const [key, value] of a) if (b.get(key) !== value) return false;

  return true;
}

function matcher<V>(now: ReadonlyMap<string, V> | undefined) {
  const seen = new Map<ReadonlyMap<string, V> | undefined, boolean>();

  return (held: ReadonlyMap<string, V> | undefined): boolean => {
    let same = seen.get(held);

    if (same === undefined) {
      same = sameEntries(held, now);
      seen.set(held, same);
    }

    return same;
  };
}

function sameFeed(a: TurnSteps | undefined, b: TurnSteps | undefined): boolean {
  if (a === b) return true;
  if (a?.status !== "ready" || b?.status !== "ready") return a?.status === b?.status;
  const [left, right] = [a.data.steps, b.data.steps];

  return left.length === right.length && left.every((step, index) => step === right[index]);
}

/**
 * The views {@linkcode transcriptTurns} lays the turns out as, keeping the view of every turn whose
 * inputs didn't change: its turn object, run and steps, the runs of the turns beside it, and the
 * live items when it is the latest. The turns from the first changed one's run on are derived
 * again, and of those only the changed ones and the turns after them in their run get new views.
 * While a run streams that is the latest turn alone, so every other turn's rows keep their props.
 */
export function turnViews(input: TranscriptInput): readonly TurnView[] {
  const { turns } = input;
  const runs = new Map(input.runs.map((run) => [run.id, run]));
  const sameCanvases = matcher(input.canvases);
  const sameWhole = matcher(input.whole);
  const reads = turns.map((turn, index) => {
    const inputs: ViewInputs = {
      run: runs.get(turn.run),
      feed: input.work.get(turn.id),
      before: turns[index - 1]?.run,
      after: turns[index + 1]?.run,
      live: index === turns.length - 1 ? input.live : undefined,
      drafts: index === turns.length - 1 ? input.drafts : undefined,
      canvases: input.canvases,
      whole: input.whole,
    };
    const held = views.get(turn);
    const same =
      held !== undefined &&
      held.inputs.run === inputs.run &&
      sameFeed(held.inputs.feed, inputs.feed) &&
      held.inputs.before === inputs.before &&
      held.inputs.after === inputs.after &&
      held.inputs.live === inputs.live &&
      held.inputs.drafts === inputs.drafts &&
      sameCanvases(held.inputs.canvases) &&
      sameWhole(held.inputs.whole);

    return { turn, inputs, view: same ? held.view : undefined };
  });
  const changed = reads.findIndex(({ view }) => view === undefined);
  let from = changed;

  while (from > 0 && turns[from - 1]?.run === turns[from]?.run) from -= 1;
  const derived = changed < 0 ? [] : transcriptTurns({ ...input, turns: turns.slice(from) });
  let runKept = true;

  return reads.flatMap(({ turn, inputs, view }, index) => {
    runKept = (runKept || turns[index - 1]?.run !== turn.run) && view !== undefined;
    const shown = runKept ? view : derived[index - from];

    if (shown !== undefined && shown !== view) views.set(turn, { view: shown, inputs });

    return shown === undefined ? [] : [shown];
  });
}

/**
 * {@linkcode clippedTexts} for every turn, keeping each turn's list while its steps don't change,
 * so a streamed token doesn't walk the steps of every turn again.
 */
export function turnClippedTexts(
  turns: readonly ChatsTurn[],
  work: ReadonlyMap<IdEntry, TurnSteps>,
): readonly ClippedText[] {
  return turns.flatMap((turn) => {
    const feed = work.get(turn.id);
    const held = clipped.get(turn);

    if (held !== undefined && sameFeed(held.feed, feed)) return held.texts;
    const texts = clippedTexts([turn], work);

    clipped.set(turn, { texts, feed });

    return texts;
  });
}
