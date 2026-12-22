package canvas

import "strings"

type Island struct {
	Source   string
	Complete bool
}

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
				islands = append(islands, Island{Source: body.String(), Complete: true})
			}
			open = false
			body.Reset()
			continue
		}
		lead := leadingSpaces(line)
		if !ui || !ended && lead <= 3 && runOf(line[lead:], char) == len(line)-lead {
			continue
		}
		// CommonMark drops the opening fence's indent from its lines.
		body.WriteString(line[min(lead, indent):])
		if ended {
			body.WriteByte('\n')
		}
	}
	if open && ui {
		islands = append(islands, Island{Source: body.String()})
	}
	return islands
}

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

func CompileIsland(source string, complete bool) (code string, runtime int, errs []string) {
	scripts, markup, unclosed := splitScripts(source)
	if complete && unclosed != "" {
		scripts = append(scripts, unclosed)
	}
	var b strings.Builder
	b.WriteString("import { " + strings.Join(strings.Fields(kitExports), ", ") + " } from \"nyte/canvas\";\n")
	b.WriteString("import { useCallback, useEffect, useMemo, useRef, useState } from \"react\";\n")
	b.WriteString("\nexport default function Island() {\n")
	for _, script := range scripts {
		b.WriteString(script)
		b.WriteString("\n")
	}
	b.WriteString("return (<Stack gap={3}>\n")
	b.WriteString(markup)
	if !complete {
		return CompileDraft(b.String(), nil)
	}
	b.WriteString("\n</Stack>);\n}\n")
	return compile(b.String(), nil)
}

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
		script, rest, closed := strings.Cut(body, "</script>")
		if !closed {
			return scripts, b.String(), body
		}
		scripts = append(scripts, script)
		b.WriteString("\n")
		source = rest
	}
}

func scriptTag(source string) int {
	for from := 0; ; {
		at := strings.Index(source[from:], "<script")
		if at < 0 {
			if tail := strings.LastIndexByte(source, '<'); tail >= 0 && cutShort(source[tail:], "<script") && tail+1 < len(source) {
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
