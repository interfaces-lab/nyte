package canvas

import (
	"slices"
	"strings"
)

// Island is a UI island in a reply: the body of a fenced code block whose
// info string is ui. Index counts the reply's islands from 0, and Complete
// says its closing fence has arrived.
type Island struct {
	Index    int
	Source   string
	Complete bool
}

// ExtractIslands finds the ui islands in markdown, which may stop anywhere
// while a reply streams. Fences follow CommonMark: up to three spaces of
// indent, three or more backticks or tildes, and a closing fence of the same
// character at least as long. A ```ui inside another fence is that fence's
// text, not an island. An opening fence is taken once its line ends, so its
// info string is whole, and a last line that could still grow into the
// closing fence is left out of the island's source.
func ExtractIslands(markdown string) []Island {
	var (
		islands []Island
		open    bool
		ui      bool
		char    byte
		length  int
		indent  int
		body    strings.Builder
	)
	for rest := markdown; rest != ""; {
		line, next, ended := strings.Cut(rest, "\n")
		rest = next
		line = strings.TrimSuffix(line, "\r")
		if !open {
			if !ended {
				break
			}
			var info string
			char, length, indent, info, open = openingFence(line)
			word, _, _ := strings.Cut(strings.ReplaceAll(info, "\t", " "), " ")
			ui = open && word == "ui"
			continue
		}
		if closingFence(line, char, length) {
			if ui {
				islands = append(islands, Island{Index: len(islands), Source: body.String(), Complete: true})
			}
			open = false
			body.Reset()
			continue
		}
		lead := leadingSpaces(line)
		if !ui || !ended && lead <= 3 && runOf(line[lead:], char) == len(line)-lead {
			// The last line could still grow into the closing fence.
			continue
		}
		// CommonMark drops the opening fence's indent from its lines.
		body.WriteString(line[min(lead, indent):])
		if ended {
			body.WriteByte('\n')
		}
	}
	if open && ui {
		islands = append(islands, Island{Index: len(islands), Source: body.String()})
	}
	return islands
}

// openingFence reads line as a code fence's opening line.
func openingFence(line string) (char byte, length, indent int, info string, ok bool) {
	indent = leadingSpaces(line)
	if indent > 3 || indent == len(line) {
		return 0, 0, 0, "", false
	}
	char = line[indent]
	if char != '`' && char != '~' {
		return 0, 0, 0, "", false
	}
	length = runOf(line[indent:], char)
	info = strings.TrimSpace(line[indent+length:])
	if length < 3 || char == '`' && strings.IndexByte(info, '`') >= 0 {
		return 0, 0, 0, "", false
	}
	return char, length, indent, info, true
}

// closingFence says whether line closes a fence of length chars.
func closingFence(line string, char byte, length int) bool {
	indent := leadingSpaces(line)
	if indent > 3 {
		return false
	}
	run := runOf(line[indent:], char)
	return run >= length && strings.TrimSpace(line[indent+run:]) == ""
}

func leadingSpaces(line string) int {
	n := 0
	for n < len(line) && line[n] == ' ' {
		n++
	}
	return n
}

func runOf(s string, c byte) int {
	n := 0
	for n < len(s) && s[n] == c {
		n++
	}
	return n
}

// islandHooks are the React hooks an island has in scope.
var islandHooks = []string{"useCallback", "useEffect", "useMemo", "useRef", "useState"}

// IslandModule makes the TSX module that draws an island's source: a
// component whose body runs the island's <script> elements in order and
// returns the rest of the source in a column Stack with a gap of 3, so the
// island's top-level parts get the kit's spacing between them. Everything nyte/canvas
// exports, useCanvasState and React's hooks are imported for it. When the
// island isn't complete, a <script> still open is left out and the JSX is
// closed with ClosePartialTSX. The module compiles as a canvas's source does.
func IslandModule(source string, complete bool) string {
	if !complete {
		return ClosePartialTSX(streamingIsland(source))
	}
	return completeIsland(source)
}

// CompileIsland compiles an island's source: as it is once complete, and
// while it streams with CompileDraft, which tries earlier closings of its
// JSX when the first doesn't compile.
func CompileIsland(source string, complete bool) (Draft, error) {
	if !complete {
		return CompileDraft(streamingIsland(source), nil)
	}
	module := completeIsland(source)
	code, runtime, errs := compile(module, nil)
	if len(errs) > 0 {
		return Draft{}, &DraftError{Errors: errs}
	}
	return Draft{Code: code, Runtime: runtime, Source: module}, nil
}

// completeIsland is the module of an island whose closing fence has arrived.
// A script with no closing tag runs to the end of the source.
func completeIsland(source string) string {
	scripts, markup, unclosed := splitScripts(source)
	if unclosed != "" {
		scripts = append(scripts, unclosed)
	}
	return islandBody(scripts, markup) + "\n</Stack>);\n}\n"
}

// streamingIsland is the module of an island still streaming, before its JSX
// is closed. A script with no closing tag yet is left out.
func streamingIsland(source string) string {
	scripts, markup, _ := splitScripts(source)
	return islandBody(scripts, markup)
}

// islandBody is an island's module up to the end of its markup: the imports,
// as kitExports lists the kit's after packages/canvas/src/kit/index.ts, the
// component's scripts, and the Stack it returns, left open.
func islandBody(scripts []string, markup string) string {
	kit := strings.Fields(kitExports)
	if !slices.Contains(kit, "useCanvasState") {
		kit = append(kit, "useCanvasState")
	}
	var b strings.Builder
	b.WriteString("import { " + strings.Join(kit, ", ") + " } from \"nyte/canvas\";\n")
	b.WriteString("import { " + strings.Join(islandHooks, ", ") + " } from \"react\";\n")
	b.WriteString("\nexport default function Island() {\n")
	for _, script := range scripts {
		b.WriteString(script)
		b.WriteString("\n")
	}
	b.WriteString("return (<Stack gap={3}>\n")
	b.WriteString(markup)
	return b.String()
}

// splitScripts takes the bodies of source's <script> elements out of it, and
// answers with them, the markup around them, and the body of a last script
// with no closing tag yet.
func splitScripts(source string) (scripts []string, markup, unclosed string) {
	var b strings.Builder
	for {
		start := scriptTag(source)
		if start < 0 {
			b.WriteString(source)
			return scripts, b.String(), ""
		}
		b.WriteString(source[:start])
		open := strings.IndexByte(source[start:], '>')
		if open < 0 {
			return scripts, b.String(), ""
		}
		body := source[start+open+1:]
		end := strings.Index(body, "</script>")
		if end < 0 {
			return scripts, b.String(), body
		}
		scripts = append(scripts, body[:end])
		b.WriteString("\n")
		source = body[end+len("</script>"):]
	}
}

// scriptTag answers with where source's first <script> tag starts, or -1.
// A tag cut short at the end of source counts, so its start is dropped too.
func scriptTag(source string) int {
	for from := 0; ; {
		at := strings.Index(source[from:], "<script")
		if at < 0 {
			if tail := strings.LastIndexByte(source, '<'); tail >= 0 && strings.HasPrefix("<script", source[tail:]) && tail+1 < len(source) {
				return tail
			}
			return -1
		}
		at += from
		after := at + len("<script")
		if after == len(source) || source[after] == '>' || isSpace(source[after]) {
			return at
		}
		from = after
	}
}

// InlineUIFormat describes ui islands for a model's system prompt.
const InlineUIFormat = "## Inline UI\n" +
	"\n" +
	"Your reply is Markdown. To show something small and interactive inside it, such as a control the user moves, a few numbers side by side or a short table, write a `ui` island: a fenced code block whose info string is `ui`. It draws in place, in the flow of your text, as soon as it streams in.\n" +
	"\n" +
	"- Use an island for a single view that fits the reply: a few Stats, a Table, a control and what it changes. Use canvas_render for anything larger, anything with its own files, or anything that needs a library (`three`, `d3-*`, `recharts`, `@nivo/*`); islands can't import.\n" +
	"- Inside the fence, write JSX with the `nyte/canvas` kit. Every kit part is in scope, with `useCanvasState(key, initial)` and React's `useState`, `useMemo`, `useEffect`, `useRef` and `useCallback`. Don't write imports.\n" +
	"- Put code in `<script>` elements: consts, hooks and handlers, as statements. They run first, in order, as the body of the island's component, and the JSX outside them is what it returns, so it can use what they declare.\n" +
	"- Keep state the user sets with `useCanvasState(key, initial)`, which works like `useState` and keeps the value with the chat under `key`, a name unique in the island.\n" +
	"- Take every colour, font and space from the kit, as a canvas does.\n" +
	"\n" +
	"A counter:\n" +
	"\n" +
	"````markdown\n" +
	"```ui\n" +
	"<script>\n" +
	"  const [count, setCount] = useCanvasState(\"count\", 0);\n" +
	"</script>\n" +
	"<Stack direction=\"row\" gap={2} align=\"center\">\n" +
	"  <Button onClick={() => setCount(count - 1)}>Less</Button>\n" +
	"  <Stat label=\"Replicas\" value={count} />\n" +
	"  <Button onClick={() => setCount(count + 1)}>More</Button>\n" +
	"</Stack>\n" +
	"```\n" +
	"````\n" +
	"\n" +
	"Two options compared:\n" +
	"\n" +
	"````markdown\n" +
	"```ui\n" +
	"<script>\n" +
	"  const options = [\n" +
	"    { name: \"Postgres\", p50: \"4 ms\", cost: \"$120\" },\n" +
	"    { name: \"SQLite\", p50: \"0.3 ms\", cost: \"$0\" },\n" +
	"  ];\n" +
	"</script>\n" +
	"<Grid columns={2}>\n" +
	"  <Stat label=\"Postgres p50\" value=\"4 ms\" />\n" +
	"  <Stat label=\"SQLite p50\" value=\"0.3 ms\" delta=\"-93%\" invert />\n" +
	"</Grid>\n" +
	"<Table\n" +
	"  columns={[\n" +
	"    { key: \"name\", label: \"Option\" },\n" +
	"    { key: \"p50\", label: \"p50\", align: \"end\" },\n" +
	"    { key: \"cost\", label: \"Monthly cost\", align: \"end\" },\n" +
	"  ]}\n" +
	"  rows={options}\n" +
	"/>\n" +
	"```\n" +
	"````\n"
