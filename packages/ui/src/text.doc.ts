import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./text.tsx")> = {
  status: "public",
  title: "Text",
  summary:
    "Text in one of the type scale's sizes and a tone, such as a caption under a title, a timestamp or a status line. It works on the web and in React Native.",
  guidance: {
    do: [
      'Keep most text at the default `"base"` size, and step down to `"sm"` or `"xs"` for details people read second, such as a time or a count.',
      'Use the tone to rank text: `"primary"` for what people read first, `"secondary"` for supporting details and `"tertiary"` for the least important.',
      "Set `tabular` on numbers that change in place, such as a timer or a count, so the digits keep their width.",
      "Pass a `p` or a heading in `render` when the text is a paragraph or a heading, such as `render={<p />}`.",
    ],
    dont: [
      "Don't use the colour tones alone to say something went wrong. Say it in the words too.",
      'Don\'t use `"info"`, `"success"`, `"warning"` or `"danger"` for decoration. Keep them for text that reports a state.',
      "Don't set a font size or colour by hand. Pick the size and tone that match.",
    ],
  },
  accessibility: [
    "A plain `span` on the web and a text element in React Native, read as part of the text around it. The tone isn't announced, so the words have to carry the meaning.",
  ],
  components: {
    Text: {
      summary:
        "The text. On the web it takes a `span`'s props, and in React Native the props of React Strict DOM's `html.span`, where `style` takes `css.create` styles.",
      props: {
        size: {
          description:
            "The step of the type scale, which sets the font size, line height and letter spacing. Sizes are in pixels on the web and points in React Native.",
          values: {
            xs: "11 pixels, for the smallest labels.",
            sm: "12 pixels, for details such as times and counts.",
            base: "13 pixels, for body text. The default.",
            lg: "15 pixels, for a lead line or a small title.",
            xl: "19 pixels, for a section title.",
            "2xl": "24 pixels, for a page title.",
            "3xl": "28 pixels, for the largest titles.",
          },
          default: "base",
        },
        tone: {
          description: "The colour, chosen by how important the text is or the state it reports.",
          values: {
            primary: "The main text colour. The default.",
            secondary: "Softer, for supporting details.",
            tertiary: "Softest, for the least important details.",
            info: "Blue, for something in progress or worth knowing.",
            success: "Green, for done or passing.",
            warning: "Amber, for something that needs attention.",
            danger: "Red, for an error or a failure.",
          },
          default: "primary",
        },
        weight: {
          description: "The font weight.",
          values: {
            regular: "The default.",
            medium: "A little heavier, for a label that should stand out from the text around it.",
            semibold: "For a title.",
          },
          default: "regular",
        },
        tabular: {
          description: "Gives every digit the same width, so numbers that change don't shift.",
          default: false,
        },
        render: {
          description: "Another element to render with the text's styles and props, such as a `p`.",
          type: "ReactElement | ((props, state) => ReactElement)",
          webOnly: true,
        },
        xstyle: {
          description:
            "StyleX styles for the text's place in a layout and how it wraps, such as `textAlign`.",
          type: 'Restyle<"Text">',
          webOnly: true,
        },
      },
    },
  },
};
