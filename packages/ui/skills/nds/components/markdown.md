# Markdown

Import from `@nyte-ai/ui/markdown`.

Draws Markdown as a message, such as an assistant's reply, and the blocks it's made of: highlighted code with a copy button, tables with resizable columns and Mermaid diagrams. The parser comes with this entry alone, and the highlighter and the diagram renderer load the first time a block needs them.

## Usage

- Import `@nyte-ai/ui/words/styles.css` once in your app. It fades in text as it streams and sizes images.
- Set `streaming` on `Markdown` while the text is still arriving, and clear it when the text is complete.
- Pass `citeFile` to turn the paths a message names, in links and in code spans, into citations with the file's icon, and `onOpenFile` to open them.
- Pass `onOpenUrl` to open web links your own way, such as in a new window.
- Draw links of your own scheme, such as `agent:`, with `schemes`. Each one renders in place of the link.
- Pass the code fence's info string as `language`, such as `"ts"`. Only its first word counts, and a language the highlighter doesn't know shows as plain text.
- Set `streaming` on a `CodeBlock` while its code is still arriving, so each update highlights only the new text.
- Use `CodeText` for code inside a popup or a tooltip, where a frame and a copy button would crowd it.
- Pass a `MermaidDiagram` the diagram's source. When the renderer can't draw it, it shows the source as a code block.
- Don't make a new `citeFile` function on every render. Each new one cites every path again, so keep it the same while the files it reads stay the same.
- Don't use `CodeBlock` for code people edit. Use the editor, and `codeBlockStyles` to match its frame.
- Don't use `MarkdownTable` for data you hold as values. Use `Table`, which sorts, aligns numbers and takes cells as React nodes.

## Accessibility

- Links and file citations are links, so the keyboard reaches them, and each shows its target in a tooltip on hover and focus.
- The copy button is named after the language, such as "Copy ts code block", and shows a tooltip.
- A long line scrolls inside its block, so the page doesn't scroll sideways.
- A Mermaid diagram is a `figure` named "Mermaid diagram". Its button shows the source as text for people who can't read the drawing.

## `Markdown`

The renderer. Its child is the Markdown text. Code fences become `CodeBlock`s, or a `MermaidDiagram` for a finished `mermaid` fence, and tables become `MarkdownTable`s.

- `children` (`string`, required): The Markdown to draw.
- `streaming` (`boolean`, default `false`): Marks text that is still arriving. New text fades in, and an open code fence highlights as it grows.
- `citeFile` (`(target: string, from: "link" | "code") => MarkdownFile | undefined`): Finds the file or folder a link's target or a code span's text names, and returns it as a `MarkdownFile`, or `undefined` for none. `from` says which it is, `"link"` or `"code"`. When the function changes, such as when a folder's files arrive, the drawn text cites its paths again without drawing it again.
- `onOpenFile` (`(target: MarkdownFileTarget) => void`): Opens a cited file or folder at its path, and its lines when it names them.
- `onOpenUrl` (`(url: string) => void`): Opens an `http` or `https` link. Without it, a click on a link follows it as the browser does.
- `schemes` (`Record<string, (link: { target: string; label: string }) => ReactNode>`): Link schemes your app draws itself, each with a function that draws one link from its target and its text. A link to `agent:abc` with `schemes={{ agent: draw }}` shows `draw({ target: "abc", label })`.

## `CodeBlock`

A framed block of highlighted code. The copy button shows on hover and on keyboard focus.

- `code` (`string`, required): The code to show.
- `language` (`string`, required): The code's language, such as `"tsx"` or `"python"`. Pass `""` for none.
- `streaming` (`boolean`, default `false`): Marks code that is still arriving. Each update then highlights only the added text.

## `CodeText`

Highlighted code with no frame and no copy button.

- `code` (`string`, required): The code to show.
- `language` (`string`, required): The code's language, such as `"ts"`.

## `MarkdownTable`

A table from Markdown. Each cell holds HTML, and people can drag a column's edge to resize it.

- `head` (`MarkdownRow`, required): The header row, a cell per column.
- `rows` (`readonly MarkdownRow[]`, required): The body rows, each with a cell per column.

## `MermaidDiagram`

A Mermaid diagram drawn from its source, with a button that switches to the source. A diagram too large to draw quickly shows as a code block.

- `source` (`string`, required): The diagram's Mermaid source.
