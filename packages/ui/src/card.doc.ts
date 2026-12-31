import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./card.tsx")> = {
  status: "public",
  title: "Card",
  summary:
    "A framed box for one group of content that people read or act on as a whole, such as a chart with its figures or a request waiting for an answer. It can carry a title, a description and actions above its content. It works on the web and in React Native.",
  guidance: {
    do: [
      "Give a card a `title` when the page shows several of them, so each one says what it holds.",
      "Put the card's own buttons in `actions`. They sit at the end of the title row.",
      "Set `padding={0}` for content that runs to the edges, such as a table or a list of rows. The title row then gets a line under it.",
      'Pick the variant by where the card sits: `"raised"` on a page, `"filled"` for a group inside a page that already has a frame, `"outline"` among other content in a column, and `"floating"` above other content.',
    ],
    dont: [
      "Don't put a card inside another card. Divide the inside with space or a `Divider`.",
      "Don't wrap every section of a page in a card. A heading and space group content with less noise.",
      "Don't use a card for a message that interrupts. Use `Dialog` or a toast.",
    ],
  },
  accessibility: [
    "A `section`. Pass `aria-label` or `aria-labelledby` when screen reader users should find it as a region.",
    "The title is an `h3`. Check that it fits the headings around the card.",
  ],
  components: {
    Card: {
      summary:
        "The card. Its children are the content, laid out in a column. It passes other props, such as `role` and `aria-label`, to its `section`, or in React Native to React Strict DOM's `html.section`.",
      props: {
        variant: {
          description: "How the card is set apart from what's behind it.",
          values: {
            raised: "A raised fill with a thin border and a soft shadow. The default.",
            outline:
              "The page's own colour with a thin border, for a card among other content in a column.",
            filled:
              "A muted fill with no border, for a group inside a page that already has a frame.",
            floating:
              "A raised fill with a deeper shadow, for a card that sits above other content, such as a request docked over a message list.",
          },
          default: "raised",
        },
        title: {
          description: "The card's heading, shown at the top.",
          type: "ReactNode",
        },
        description: {
          description:
            "A sentence under the title that says what the card shows. It only shows when the card has a `title` or `actions`.",
          type: "ReactNode",
        },
        actions: {
          description: "Buttons or other controls at the end of the title row.",
          type: "ReactNode",
        },
        padding: {
          description:
            "The space inside the card around its content, in steps of the space scale. `0` lets the content run to the edges.",
          type: "0 | 2 | 3 | 4",
          default: 4,
        },
        gap: {
          description:
            "The space between the content's children, in steps of the space scale. `2` is `space.s2`, 8px at the default scale.",
          type: "0 | 0.5 | 1 | 1.5 | 2 | 3 | 4 | 6",
          default: 2,
        },
        xstyle: {
          description:
            "StyleX styles for the card's place in a layout and its size, such as `flex` or `maxWidth`, and its `borderRadius` and `overflow`.",
          type: 'Restyle<"Card">',
          webOnly: true,
        },
      },
    },
  },
};
