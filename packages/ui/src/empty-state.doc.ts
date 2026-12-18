import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./empty-state.tsx")> = {
  status: "public",
  title: "Empty state",
  summary:
    "What a pane shows when nothing is open in it, such as an editor with no file. It centres a column of places to start: a search box, a few common actions and a list of recent items.",
  guidance: {
    do: [
      "Lead with the action people take most, such as a search box to open a file, and give it focus.",
      'Group the rest in `EmptyState.Section`s with short titles, such as "Start" and "Recent", and put a `Row` in each for every item.',
      "Put it in a scrolling container that fills the pane, so a long list of recent items scrolls.",
    ],
    dont: [
      "Don't add an illustration or a large icon. The actions are the content.",
      "Don't explain what the pane is for. The actions show it.",
      "Don't use it for a list with no results. Say what's missing in a line of text where the list would be.",
    ],
  },
  accessibility: [
    "Each `EmptyState.Section` is a `section` named by its title, an `h2`, so screen reader users can jump between them.",
  ],
  components: {
    EmptyState: {
      summary:
        "The centred column, at most 880px wide, with space above it that grows with the window's height. It takes a `div`'s props.",
      props: {
        xstyle: {
          description:
            "StyleX styles for the column's place in a layout and its size, such as `maxWidth`.",
          type: 'Restyle<"EmptyState">',
          webOnly: true,
        },
      },
    },
    "EmptyState.Section": {
      summary:
        "A titled list inside the column. Its children follow a small heading. It takes a `section`'s props.",
      props: {
        title: {
          description: "The section's heading, a word or two in sentence case.",
          type: "ReactNode",
          required: true,
        },
      },
    },
  },
};
