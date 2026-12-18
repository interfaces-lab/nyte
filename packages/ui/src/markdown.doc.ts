import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./markdown.tsx")> = {
  status: "public",
  title: "Markdown",
  summary:
    "The blocks a Markdown message is made of: highlighted code with a copy button, tables with resizable columns and Mermaid diagrams. The highlighter and the diagram renderer load the first time a block needs them, so pages without code or diagrams don't download them.",
  guidance: {
    do: [
      "Pass the code fence's info string as `language`, such as `\"ts\"`. Only its first word counts, and a language the highlighter doesn't know shows as plain text.",
      "Set `streaming` on a `CodeBlock` while its code is still arriving, so each update highlights only the new text.",
      "Use `CodeText` for code inside a popup or a tooltip, where a frame and a copy button would crowd it.",
      "Pass a `MermaidDiagram` the diagram's source. It shows a code block while the renderer can't draw it.",
    ],
    dont: [
      "Don't use `CodeBlock` for code people edit. Use the editor, and `codeBlockStyles` to match its frame.",
      "Don't use `MarkdownTable` for data you hold as values. Use `Table`, which sorts, aligns numbers and takes cells as React nodes.",
    ],
  },
  accessibility: [
    'The copy button is named after the language, such as "Copy ts code block", and shows a tooltip.',
    "A long line scrolls inside its block, so the page doesn't scroll sideways.",
    'A Mermaid diagram is a `figure` named "Mermaid diagram". Its button shows the source as text for people who can\'t read the drawing.',
  ],
  components: {
    CodeBlock: {
      summary:
        "A framed block of highlighted code. The copy button shows on hover and on keyboard focus.",
      props: {
        code: { description: "The code to show.", type: "string", required: true },
        language: {
          description: 'The code\'s language, such as `"tsx"` or `"python"`. Pass `""` for none.',
          type: "string",
          required: true,
        },
        streaming: {
          description:
            "Marks code that is still arriving. Each update then highlights only the added text.",
          default: false,
        },
      },
    },
    CodeText: {
      summary: "Highlighted code with no frame and no copy button.",
      props: {
        code: { description: "The code to show.", type: "string", required: true },
        language: {
          description: 'The code\'s language, such as `"ts"`.',
          type: "string",
          required: true,
        },
      },
    },
    MarkdownTable: {
      summary:
        "A table from Markdown. Each cell holds HTML, and people can drag a column's edge to resize it.",
      props: {
        head: {
          description: "The header row, a cell per column.",
          type: "MarkdownRow",
          required: true,
        },
        rows: {
          description: "The body rows, each with a cell per column.",
          type: "readonly MarkdownRow[]",
          required: true,
        },
      },
    },
    MermaidDiagram: {
      summary:
        "A Mermaid diagram drawn from its source, with a button that switches to the source. A diagram too large to draw quickly shows as a code block.",
      props: {
        source: {
          description: "The diagram's Mermaid source.",
          type: "string",
          required: true,
        },
      },
    },
  },
};
