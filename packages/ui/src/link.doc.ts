import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./link.tsx")> = {
  status: "public",
  title: "Link",
  summary:
    "A link inside a sentence, such as a page to visit in a sign-in step or the docs from an error page. It's underlined, so it reads as a link without relying on colour.",
  guidance: {
    do: [
      'Write link text that says where it goes, such as "Read the docs", so it makes sense on its own.',
      'Pass your router\'s link element in `render`, such as `render={<RouterLink to="/docs" />}`, to move between pages of the app without a reload.',
      'Set `target="_blank"` and `rel="noreferrer"` on a link that leaves the app.',
    ],
    dont: [
      'Don\'t write "click here" or "learn more" as the whole link text.',
      "Don't use a Link for an action that changes something, such as saving. Use a `Button`.",
      "Don't use a Link on its own line as a call to action. Use a `Button` or `ButtonLink`.",
    ],
  },
  accessibility: [
    "Renders a native `a`, so it's in the tab order and Enter follows it. Give it an `href`, or a router link in `render`, or it isn't focusable.",
    "The underline is always there and darkens on hover and focus, so the link stands out from the text around it by more than colour.",
  ],
  components: {
    Link: {
      summary:
        "The link. It takes an `a`'s props and inherits the size and weight of the text around it.",
      props: {
        render: {
          description:
            "Another element to render with the link's styles and props, such as a router's link component.",
          type: "ReactElement | ((props, state) => ReactElement)",
        },
        xstyle: {
          description:
            "StyleX styles for the link's place in a layout, its text and its colour, such as `color`.",
          type: 'Restyle<"Link">',
          webOnly: true,
        },
      },
    },
  },
};
