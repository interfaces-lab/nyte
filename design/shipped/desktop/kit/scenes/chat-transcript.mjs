import {
  ago, at, attachments, BACKOFF, button, call, child, composer, field, image, messages, MODELS, NYTE, open, PROMPT, refuse, REPLY, RETRY_ROW, RUNNING, said, shell, STEPS, thought, thread, turn, unfold,
} from "../samples/chat.mjs";

const NOW = Date.parse("2026-01-01T12:00:00Z");
const transcript = (scene) => ({ surface: "desktop-chat/Chat transcript", ...scene });
const scrollTo = (page, top) =>
  messages(page).evaluate((region, to) => {
    // The app follows new output until the reader scrolls, so say it was the reader.
    region.dispatchEvent(new WheelEvent("wheel", { deltaY: -10, bubbles: true }));
    region.scrollTop = to < 0 ? region.scrollHeight + to : to;
  }, top);

const LONG = [
  turn("sleep", 58, "Why does the server log 40 reconnects a second after the laptop wakes?", "Each window holds its own socket, and all of them close when the machine sleeps. On wake every one retries at once, with no wait between tries.\n\n1. The socket closes and calls `reconnect()` straight away.\n2. Tailscale needs a second or two to come back, so the first tries fail.\n3. Each failure calls `reconnect()` again.\n\nWith three windows open that is 40 tries a second until the network returns. The server answers none of them, so its log fills with refused handshakes."),
  turn("where", 44, "Where should the wait live?", "In the connection, not in each feed. One timer per socket keeps every window's feeds together, and the feeds already know how to start again once it opens.\n\n`packages/sdk/src/connect/socket.ts` is the only place that opens a socket, so the wait belongs next to it. I would keep the timing in a file of its own: it is pure, and the tests can cover it without a socket.\n\nThree numbers decide how it feels:\n\n- The first wait, 250 ms, which nobody notices.\n- The longest wait, 30 s, which keeps a sleeping server quiet.\n- The jitter, a quarter of the wait, so windows don't retry together."),
  turn("retry", 16, PROMPT, REPLY),
];

export default [
  {
    ...thread({ steps: STEPS }),
    ...transcript({
      name: "transcript",
      doc: "Files and folders dropped anywhere on the chat go to the composer. Page Up and Page Down in the composer scroll the transcript.",
      actions: { "transcript.scroll-keys": null, "transcript.page-from-composer": null, "transcript.wheel-over-dock": null, "transcript.drop-files": null },
    }),
  },
  { ...thread({ watch: { "turns.watch": undefined }, call: { "chats.read": undefined } }), ...transcript({ name: "transcript-loading", doc: "Drawn once the chat has taken a second to load.", steps: (page) => page.waitForTimeout(1400) }) },
  { ...thread({ turns: [] }), ...transcript({ name: "transcript-empty" }) },
  {
    ...thread({ call: { "chats.read": { error: "The server closed the stream." } } }),
    ...transcript({
      name: "transcript-load-error",
      doc: "The cause is the line's title.",
      steps: refuse("turns.watch", "The server closed the stream."),
      actions: { "transcript.try-again": button("Try Again") },
    }),
  },
  { ...thread({ turns: [turn("retry", 16, PROMPT, REPLY)], change: { earlier: "turn_sleep" } }), ...transcript({ name: "transcript-loading-earlier" }) },
  {
    ...thread({ change: { earlier: "turn_sleep" }, call: { "turns.list": { error: "The server closed the stream." } } }),
    ...transcript({ name: "transcript-earlier-stalled", actions: { "transcript.show-earlier": button("Show Earlier Steps") } }),
  },
  {
    ...thread({ turns: [{ ...turn("retry", 16, PROMPT, REPLY), steps: STEPS, earlier_steps: "4" }], call: { "work.list": { error: "The server closed the stream." } } }),
    ...transcript({ name: "transcript-earlier-steps-of-turn", actions: { "transcript.show-earlier-steps-of-turn": button("Show Earlier Steps") } }),
  },
  { ...thread({ turns: [open("retry", 1, PROMPT)], run: RUNNING }), ...transcript({ name: "transcript-working" }) },
  { ...thread({ turns: [open("retry", 1, PROMPT)], run: RUNNING }), ...transcript({ name: "transcript-working-slow", steps: (page) => page.clock.fastForward(20_000) }) },
  { ...thread({ turns: [open("retry", 1, PROMPT)], run: { ...RUNNING, waiting: { on: "subagent", title: "Audit the socket" } } }), ...transcript({ name: "transcript-waiting-label" }) },
  {
    ...thread({ turns: [open("retry", 1, PROMPT)], steps: STEPS.slice(0, 3), run: { ...RUNNING, retry: { attempt: 2, until: new Date(NOW + 14_000).toISOString(), reason: "Overloaded" } } }),
    ...transcript({ name: "transcript-retrying", doc: "Counts down, then reads Retrying… The provider's reason is the line's title." }),
  },
  { ...thread({ turns: LONG, live: [{ id: "compact", kind: "compaction", text: "" }], run: RUNNING }), ...transcript({ name: "transcript-compacting" }) },
  {
    ...thread({
      turns: [
        LONG[1],
        {
          ...LONG[2],
          steps: [
            {
              key: "compact:1",
              entry: "entry_compact",
              kind: "compaction",
              created_at: at(1),
              text: "The chat fixes reconnects after sleep. Decisions so far:\n\n- The wait lives in `connect/backoff.ts`, one timer per socket.\n- 250 ms first, 30 s at most, with a quarter of jitter.\n- Still open: whether waking the machine should reset the wait.",
            },
          ],
        },
      ],
    }),
    ...transcript({ name: "transcript-summarized", steps: async (page) => button("Chat context summarized")(page).click(), actions: { "transcript.context-summary": button("Chat context summarized") } }),
  },
  {
    ...thread({ turns: LONG.map((one, index) => ({ ...one, answer: { ...one.answer, sequence: String(index + 1) } })), change: { read_through: "1" } }),
    ...transcript({ name: "transcript-unread", steps: (page) => scrollTo(page, 260), doc: "New marks the first reply that arrived while the chat was closed." }),
  },
  {
    ...thread({ turns: LONG }),
    ...transcript({
      name: "transcript-scrolled-up",
      height: 620,
      steps: (page) => scrollTo(page, 150),
      doc: "The current prompt sticks to the top while its answer scrolls.",
      actions: { "transcript.scroll-to-bottom": button("Scroll to bottom") },
    }),
  },
  {
    ...thread({ turns: [turn("job", 58, undefined, `${LONG[0].answer.text}\n\n${LONG[1].answer.text}`, { job: { id: "term_1", command: "tail -f ~/.nyte/server.log" }, end: "completed" })] }),
    ...transcript({ name: "transcript-top-fade", height: 560, steps: (page) => scrollTo(page, 90), doc: "The top fades while no prompt is stuck to it." }),
  },
  { ...thread({ turns: [turn("log", 20, "handshake refused\n".repeat(6000), REPLY)] }), ...transcript({ name: "transcript-message-too-long" }) },
];
