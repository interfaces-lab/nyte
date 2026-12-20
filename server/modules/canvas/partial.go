package canvas

import (
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

// PartialToolSource reads canvas_render's input while it streams in:
// argsJSON is a prefix of a JSON object such as {"title": .., "source": ..,
// "files": {..}}. It answers with source decoded as far as it has come, and
// with every file whose content has started, the last one possibly cut short.
// ok is false until the source string has started. An escape or a UTF-8
// sequence cut in two is left out until the rest arrives.
func PartialToolSource(argsJSON string) (source string, files map[string]string, ok bool) {
	in := readPartialInput(argsJSON)
	return in.source, in.files, in.started
}

// partialInput is what has streamed in of canvas_render's input.
type partialInput struct {
	source string
	files  map[string]string
	// started says the source string has started.
	started bool
	// title is as far as it has come.
	title string
	// canvas is the canvas the call adds a version to, once its string
	// has ended.
	canvas string
}

func readPartialInput(argsJSON string) (in partialInput) {
	r := jsonReader{s: argsJSON}
	r.space()
	if !r.eat('{') {
		return in
	}
	for {
		r.space()
		if r.done() || r.peek() == '}' {
			return in
		}
		if r.eat(',') {
			continue
		}
		key, complete := r.string()
		if !complete {
			return in
		}
		r.space()
		if !r.eat(':') {
			return in
		}
		r.space()
		quoted := !r.done() && r.peek() == '"'
		switch {
		case key == "source" && quoted:
			in.source, complete = r.string()
			in.started = true
		case key == "title" && quoted:
			in.title, complete = r.string()
		case key == "canvas" && quoted:
			var canvas string
			if canvas, complete = r.string(); complete {
				in.canvas = canvas
			}
		case key == "files" && !r.done() && r.peek() == '{':
			complete = r.files(&in.files)
		default:
			complete = r.skip()
		}
		if !complete {
			return in
		}
	}
}

// jsonReader reads a JSON text that may end anywhere.
type jsonReader struct {
	s string
	i int
}

func (r *jsonReader) done() bool { return r.i >= len(r.s) }

func (r *jsonReader) peek() byte { return r.s[r.i] }

func (r *jsonReader) eat(c byte) bool {
	if r.done() || r.s[r.i] != c {
		return false
	}
	r.i++
	return true
}

func (r *jsonReader) space() {
	for !r.done() && strings.IndexByte(" \t\r\n", r.s[r.i]) >= 0 {
		r.i++
	}
}

// files reads an object of file names to contents into files, and reports
// whether it ended.
func (r *jsonReader) files(files *map[string]string) bool {
	r.i++
	for {
		r.space()
		switch {
		case r.done():
			return false
		case r.eat('}'):
			return true
		case r.eat(','):
			continue
		}
		name, complete := r.string()
		if !complete {
			return false
		}
		r.space()
		if !r.eat(':') {
			return false
		}
		r.space()
		if r.done() {
			return false
		}
		if r.peek() != '"' {
			if !r.skip() {
				return false
			}
			continue
		}
		content, complete := r.string()
		if *files == nil {
			*files = map[string]string{}
		}
		(*files)[name] = content
		if !complete {
			return false
		}
	}
}

// string decodes the string at r.i, or as much of it as has arrived, and
// reports whether its closing quote was read.
func (r *jsonReader) string() (string, bool) {
	if r.done() || r.peek() != '"' {
		return "", false
	}
	r.i++
	var b strings.Builder
	for !r.done() {
		switch c := r.s[r.i]; c {
		case '"':
			r.i++
			return b.String(), true
		case '\\':
			n, ok := decodeEscape(r.s[r.i:], &b)
			if !ok {
				r.i = len(r.s)
				return trimPartialRune(b.String()), false
			}
			r.i += n
		default:
			start := r.i
			for !r.done() && r.s[r.i] != '"' && r.s[r.i] != '\\' {
				r.i++
			}
			b.WriteString(r.s[start:r.i])
		}
	}
	return trimPartialRune(b.String()), false
}

// decodeEscape writes the escape at the start of s to b and answers with its
// length, or reports false when s ends before the escape does.
func decodeEscape(s string, b *strings.Builder) (int, bool) {
	if len(s) < 2 {
		return 0, false
	}
	switch c := s[1]; c {
	case 'b':
		b.WriteByte('\b')
	case 'f':
		b.WriteByte('\f')
	case 'n':
		b.WriteByte('\n')
	case 'r':
		b.WriteByte('\r')
	case 't':
		b.WriteByte('\t')
	case 'u':
		if len(s) < 6 {
			return 0, false
		}
		unit, err := strconv.ParseUint(s[2:6], 16, 16)
		if err != nil {
			b.WriteRune(utf8.RuneError)
			return 6, true
		}
		r := rune(unit)
		if !utf16.IsSurrogate(r) {
			b.WriteRune(r)
			return 6, true
		}
		if r < 0xdc00 {
			rest := s[6:]
			if len(rest) < 6 && strings.HasPrefix(`\u`, rest[:min(len(rest), 2)]) {
				return 0, false
			}
			if strings.HasPrefix(rest, `\u`) {
				if low, err := strconv.ParseUint(rest[2:6], 16, 16); err == nil {
					if pair := utf16.DecodeRune(r, rune(low)); pair != utf8.RuneError {
						b.WriteRune(pair)
						return 12, true
					}
				}
			}
		}
		b.WriteRune(utf8.RuneError)
		return 6, true
	default:
		b.WriteByte(c)
	}
	return 2, true
}

// skip passes over the value at r.i and reports whether it ended.
func (r *jsonReader) skip() bool {
	if r.done() {
		return false
	}
	switch r.peek() {
	case '"':
		_, complete := r.string()
		return complete
	case '{', '[':
		depth := 0
		for !r.done() {
			switch r.peek() {
			case '"':
				if _, complete := r.string(); !complete {
					return false
				}
				continue
			case '{', '[':
				depth++
			case '}', ']':
				depth--
				if depth == 0 {
					r.i++
					return true
				}
			}
			r.i++
		}
		return false
	}
	for !r.done() && strings.IndexByte(",}] \t\r\n", r.peek()) < 0 {
		r.i++
	}
	return !r.done()
}

// trimPartialRune drops a UTF-8 sequence cut short at the end of s.
func trimPartialRune(s string) string {
	for back := 1; back <= utf8.UTFMax && back <= len(s); back++ {
		if start := len(s) - back; utf8.RuneStart(s[start]) {
			if !utf8.FullRuneInString(s[start:]) {
				return s[:start]
			}
			return s
		}
	}
	return s
}

// ClosePartialTSX turns TSX cut short by a stream into a module esbuild can
// compile. It lexes src while keeping the stack of what is open (brackets,
// strings, template literals, JSX tags, elements, fragments and expression
// containers), cuts back to the last point where the code before it is whole
// once those are closed, and closes them. A point is whole at the end of a
// JSX child, an element, an attribute or a tag's name, after a statement's
// ; or a list's comma, after a complete string, and after a brace or square bracket that
// opens, and after any bracket that closes. A module that hasn't
// reached its default export gets one: its last top-level component function
// that takes no props, or a component that draws nothing. A whole module comes back as it is.
func ClosePartialTSX(src string) string {
	l := lexTSX(src)
	if l.clean {
		return withDefaultExport(src, l.exported, l.component)
	}
	if len(l.cuts) == 0 {
		return withDefaultExport("", false, "")
	}
	last := l.cuts[len(l.cuts)-1]
	return withDefaultExport(last.close(src), last.exported, last.component)
}

// Draft is a canvas compiled from source still streaming in.
type Draft struct {
	// Code is the compiled ES module and Runtime the canvas shell runtime it
	// needs, as canvas.render keeps them.
	Code    string
	Runtime int
	// Source is the closed entry module that compiled.
	Source string
}

// DraftError is why a draft or an island didn't compile: compile's errors,
// for a draft those of its first try, which closes at the last whole point.
type DraftError struct {
	Errors []string
}

func (e *DraftError) Error() string {
	return "canvas: it doesn't compile: " + strings.Join(e.Errors, "; ")
}

// maxDraftTries bounds how many closings of a draft CompileDraft compiles.
const maxDraftTries = 5

// CompileDraft compiles source and files, the parts of a canvas_render call
// that have streamed in so far, to draw it before the call ends. It closes
// each with ClosePartialTSX and compiles; when that fails, it tries closing
// the entry module at earlier whole points, first the one before, then each
// one nesting less deep than the last tried, up to five tries in all.
func CompileDraft(source string, files map[string]string) (Draft, error) {
	closed := make(map[string]string, len(files))
	for name, file := range files {
		if strings.HasSuffix(name, ".ts") || strings.HasSuffix(name, ".tsx") {
			if l := lexTSX(file); !l.clean && len(l.cuts) > 0 {
				file = l.cuts[len(l.cuts)-1].close(file)
			}
		}
		closed[name] = file
	}

	l := lexTSX(source)
	var tries []string
	if l.clean {
		tries = append(tries, withDefaultExport(source, l.exported, l.component))
	}
	picked, depth := 0, -1
	for k := len(l.cuts) - 1; k >= 0 && len(tries) < maxDraftTries; k-- {
		at := l.cuts[k]
		if picked >= 2 && at.open.level() >= depth {
			continue
		}
		picked, depth = picked+1, at.open.level()
		tries = append(tries, withDefaultExport(at.close(source), at.exported, at.component))
	}
	if len(tries) == 0 {
		tries = append(tries, withDefaultExport("", false, ""))
	}

	var first []string
	for _, try := range tries {
		code, runtime, errs := compile(try, closed)
		if len(errs) == 0 {
			return Draft{Code: code, Runtime: runtime, Source: try}, nil
		}
		if first == nil {
			first = errs
		}
	}
	return Draft{}, &DraftError{Errors: first}
}

// withDefaultExport adds a default export to src when it has none: name, or
// a component that draws nothing.
func withDefaultExport(src string, exported bool, name string) string {
	switch {
	case exported:
		return src
	case name != "":
		return src + "\nexport default " + name + ";\n"
	default:
		return src + "\nexport default function Draft() {\n  return null;\n}\n"
	}
}

type frameKind uint8

const (
	frameParen frameKind = iota
	frameBracket
	frameBrace
	frameTemplate
	frameTemplateExpr
	frameAttrExpr
	frameChildExpr
	frameTag
	frameChildren
)

// frame is one construct open at a point in the source. Frames are never
// changed once made, so a cut keeps the stack it was taken with.
type frame struct {
	kind   frameKind
	name   string
	parent *frame
	depth  int
	// inTemplate counts the template literals open at or below this frame;
	// no cut is taken inside one.
	inTemplate int
	// cuts is how many cuts were taken before a paren opened, to drop the
	// ones inside it once it turns out to be an arrow function's parameters.
	cuts int
}

func (f *frame) level() int {
	if f == nil {
		return 0
	}
	return f.depth
}

func (f *frame) is(kinds ...frameKind) bool {
	if f == nil {
		return false
	}
	for _, kind := range kinds {
		if f.kind == kind {
			return true
		}
	}
	return false
}

// cut is a point where the source before it is whole once open is closed.
type cut struct {
	at        int
	open      *frame
	exported  bool
	component string
}

// close answers with src up to the cut and the closers of what is open.
func (c cut) close(src string) string {
	var b strings.Builder
	b.WriteString(src[:c.at])
	for f := c.open; f != nil; f = f.parent {
		switch f.kind {
		case frameParen:
			b.WriteByte(')')
		case frameBracket:
			b.WriteByte(']')
		case frameBrace, frameTemplateExpr, frameAttrExpr, frameChildExpr:
			b.WriteByte('}')
		case frameTemplate:
			b.WriteByte('`')
		case frameTag:
			b.WriteString(" />")
		case frameChildren:
			b.WriteString("</" + f.name + ">")
		}
	}
	return b.String()
}

type lexMode uint8

const (
	modeCode lexMode = iota
	modeTemplate
	modeTag
	modeChildren
)

type tsxLexer struct {
	src string
	i   int
	top *frame
	// expr says an expression may start at i, so < opens JSX and / a regex.
	expr bool
	dot  bool
	// arrowCuts is the cut count when the paren that just closed opened, or
	// -1; a => right after it drops the cuts taken inside it.
	arrowCuts int
	// inImport says a top-level import hasn't reached its module's name, so
	// no cut is taken in it.
	inImport bool
	// afterParen is the cut after a paren that just closed, taken only once
	// the next token shows the paren isn't an arrow function's parameters.
	afterParen *cut
	cuts       []cut
	// clean says the source ended outside any construct or unfinished token.
	clean bool

	exported, afterExport, afterFunction bool
	component                            string
}

func lexTSX(src string) *tsxLexer {
	l := &tsxLexer{src: src, expr: true, arrowCuts: -1, cuts: []cut{{}}}
	for l.i < len(l.src) {
		var more bool
		switch l.mode() {
		case modeCode:
			more = l.code()
		case modeTemplate:
			more = l.template()
		case modeTag:
			more = l.tag()
		case modeChildren:
			more = l.children()
		}
		if !more {
			return l
		}
	}
	l.clean = l.top == nil
	return l
}

func (l *tsxLexer) mode() lexMode {
	switch {
	case l.top.is(frameTemplate):
		return modeTemplate
	case l.top.is(frameTag):
		return modeTag
	case l.top.is(frameChildren):
		return modeChildren
	}
	return modeCode
}

func (l *tsxLexer) push(kind frameKind, name string) {
	f := &frame{kind: kind, name: name, parent: l.top, depth: l.top.level() + 1, cuts: len(l.cuts)}
	if l.top != nil {
		f.inTemplate = l.top.inTemplate
	}
	if kind == frameTemplate {
		f.inTemplate++
	}
	l.top = f
}

func (l *tsxLexer) pop() *frame {
	f := l.top
	l.top = f.parent
	return f
}

// safe takes a cut at i.
func (l *tsxLexer) safe() { l.safeAt(l.i) }

func (l *tsxLexer) safeAt(at int) {
	if l.inImport || l.top != nil && l.top.inTemplate > 0 {
		return
	}
	c := cut{at: at, open: l.top, exported: l.exported, component: l.component}
	if n := len(l.cuts); n > 0 && l.cuts[n-1].at == at {
		l.cuts[n-1] = c
		return
	}
	l.cuts = append(l.cuts, c)
}

// code reads one token of code, and reports false when the source ends inside
// it.
func (l *tsxLexer) code() bool {
	s, i := l.src, l.i
	c := s[i]
	next := byte(0)
	if i+1 < len(s) {
		next = s[i+1]
	}
	if pending := l.afterParen; pending != nil && !isSpace(c) && (c != '/' || next != '/' && next != '*') {
		if c == '=' && next == 0 {
			return false
		}
		l.afterParen = nil
		if c != '=' || next != '>' {
			l.cuts = append(l.cuts, *pending)
		}
	}
	switch {
	case isSpace(c):
		l.i++
	case c == '/' && next == '/':
		end := strings.IndexByte(s[i:], '\n')
		if end < 0 {
			l.i = len(s)
			return true
		}
		l.i += end
	case c == '/' && next == '*':
		end := strings.Index(s[i+2:], "*/")
		if end < 0 {
			return false
		}
		l.i = i + 2 + end + 2
	case c == '\'' || c == '"':
		end := scanQuoted(s, i+1, c)
		if end < 0 {
			return false
		}
		l.i = end
		l.value()
		if l.top == nil {
			l.inImport = false
		}
		l.safe()
	case c == '`':
		l.i++
		l.push(frameTemplate, "")
	case c == '/' && l.expr:
		end := scanRegex(s, i+1)
		if end == -1 {
			return false
		}
		if end == -2 {
			l.i++
			l.punct()
			return true
		}
		for end < len(s) && isIdentPart(s[end]) {
			end++
		}
		l.i = end
		l.value()
	case isIdentStart(c):
		end := i + 1
		for end < len(s) && isIdentPart(s[end]) {
			end++
		}
		l.i = end
		l.word(s[i:end])
	case isDigit(c) || c == '.' && isDigit(next):
		end := i + 1
		for end < len(s) && (isIdentPart(s[end]) || s[end] == '.' ||
			(s[end] == '+' || s[end] == '-') && (s[end-1] == 'e' || s[end-1] == 'E')) {
			end++
		}
		l.i = end
		l.value()
	case c == '<' && l.expr:
		if next == 0 {
			return false
		}
		if next == '>' || isIdentStart(next) {
			return l.openTag()
		}
		l.i++
		l.punct()
	case c == '(':
		l.i++
		l.push(frameParen, "")
		l.punct()
	case c == '[':
		l.i++
		l.push(frameBracket, "")
		l.punct()
		l.safe()
	case c == '{':
		l.i++
		l.push(frameBrace, "")
		l.punct()
		l.safe()
	case c == ')' || c == ']' || c == '}':
		l.i++
		l.closeBracket(c)
	case c == ';' || c == ',':
		l.i++
		l.punct()
		l.safe()
	case c == '=' && next == '>':
		l.i += 2
		if l.arrowCuts >= 0 {
			l.cuts = l.cuts[:l.arrowCuts]
		}
		l.punct()
	default:
		l.i++
		l.punct()
		l.dot = c == '.'
	}
	return true
}

// closeBracket ends the frame c closes, which i is already past.
func (l *tsxLexer) closeBracket(c byte) {
	want := []frameKind{frameBrace, frameTemplateExpr, frameAttrExpr, frameChildExpr}
	switch c {
	case ')':
		want = []frameKind{frameParen}
	case ']':
		want = []frameKind{frameBracket}
	}
	f := l.top
	for f != nil && !f.is(want...) && f.is(frameParen, frameBracket, frameBrace) {
		f = f.parent
	}
	if !f.is(want...) {
		l.punct()
		return
	}
	l.top = f
	closed := l.pop()
	switch closed.kind {
	case frameAttrExpr, frameChildExpr:
		l.safe()
	case frameTemplateExpr:
	default:
		l.expr, l.dot = false, false
		l.arrowCuts = -1
		if closed.kind != frameParen {
			l.safe()
			return
		}
		l.arrowCuts = closed.cuts
		if l.top == nil || l.top.inTemplate == 0 {
			l.afterParen = &cut{at: l.i, open: l.top, exported: l.exported, component: l.component}
		}
	}
}

func (l *tsxLexer) punct() {
	l.expr, l.dot, l.arrowCuts = true, false, -1
	l.afterExport, l.afterFunction = false, false
}

func (l *tsxLexer) value() {
	l.expr, l.dot, l.arrowCuts = false, false, -1
	l.afterExport, l.afterFunction = false, false
}

// exprKeywords are the words after which an expression may start.
var exprKeywords = map[string]bool{
	"return": true, "typeof": true, "case": true, "do": true, "else": true, "in": true,
	"of": true, "new": true, "delete": true, "void": true, "throw": true, "yield": true,
	"await": true, "instanceof": true, "default": true, "extends": true, "as": true,
	"satisfies": true, "keyof": true, "if": true, "for": true, "while": true, "switch": true,
	"try": true, "catch": true, "finally": true, "function": true, "const": true, "let": true,
	"var": true, "class": true, "import": true, "export": true, "from": true, "break": true,
	"continue": true, "type": true, "interface": true, "enum": true, "declare": true,
}

// word reads an identifier or keyword, and follows the top level's export
// default and component functions.
func (l *tsxLexer) word(w string) {
	afterExport, afterFunction := l.afterExport, l.afterFunction
	property := l.dot
	switch {
	case exprKeywords[w] && !property:
		l.punct()
	default:
		l.value()
	}
	if l.top != nil || property {
		return
	}
	switch {
	case w == "import":
		l.safeAt(l.i - len(w))
		l.inImport = true
	case w == "export":
		l.afterExport = true
	case w == "default" && afterExport:
		l.exported = true
	case w == "function":
		l.afterFunction = true
	case afterFunction && w[0] >= 'A' && w[0] <= 'Z':
		// Only a component that takes no props can stand in as the default
		// export.
		i := skipSpace(l.src, l.i)
		if i < len(l.src) && l.src[i] == '(' {
			if i = skipSpace(l.src, i+1); i < len(l.src) && l.src[i] == ')' {
				l.component = w
			}
		}
	}
}

// openTag reads the < and name that open a JSX element or fragment.
func (l *tsxLexer) openTag() bool {
	s := l.src
	if s[l.i+1] == '>' {
		l.i += 2
		l.push(frameChildren, "")
		return true
	}
	end := l.i + 1
	for end < len(s) && (isIdentPart(s[end]) || s[end] == '.' || s[end] == ':' || s[end] == '-') {
		end++
	}
	if end == len(s) {
		return false
	}
	l.push(frameTag, s[l.i+1:end])
	l.i = end
	l.safe()
	return true
}

// endElement follows an element that just closed.
func (l *tsxLexer) endElement() {
	if l.mode() == modeCode {
		l.value()
	}
	l.safe()
}

// tag reads one piece of an open tag: an attribute, a spread, or its end.
func (l *tsxLexer) tag() bool {
	s, i := l.src, l.i
	switch c := s[i]; {
	case isSpace(c) || c == '=':
		l.i++
	case c == '/':
		if i+1 == len(s) {
			return false
		}
		l.i++
		if s[i+1] == '>' {
			l.i++
			l.pop()
			l.endElement()
		}
	case c == '>':
		l.i++
		name := l.pop().name
		l.push(frameChildren, name)
	case c == '{':
		l.i++
		l.push(frameAttrExpr, "")
		l.punct()
	case c == '"' || c == '\'':
		end := strings.IndexByte(s[i+1:], c)
		if end < 0 {
			return false
		}
		l.i = i + 1 + end + 1
		l.safe()
	case isIdentStart(c):
		end := i + 1
		for end < len(s) && (isIdentPart(s[end]) || s[end] == '-' || s[end] == ':') {
			end++
		}
		if end == len(s) {
			return false
		}
		l.i = end
		if j := skipSpace(s, end); j < len(s) && s[j] != '=' {
			l.safe()
		}
	default:
		l.i++
	}
	return true
}

// children reads an element's text up to its next child or its closing tag.
func (l *tsxLexer) children() bool {
	s, i := l.src, l.i
	switch s[i] {
	case '<':
		l.safe()
		if i+1 == len(s) {
			return false
		}
		if s[i+1] != '/' {
			return l.openTag()
		}
		end := strings.IndexByte(s[i+2:], '>')
		if end < 0 {
			return false
		}
		l.i = i + 2 + end + 1
		l.pop()
		l.endElement()
	case '{':
		l.safe()
		l.i++
		l.push(frameChildExpr, "")
		l.punct()
		l.safe()
	default:
		end := strings.IndexAny(s[i:], "<{")
		if end >= 0 {
			l.i = i + end
			return true
		}
		l.i = len(s)
		at := len(s)
		if amp := strings.LastIndexByte(s[i:], '&'); amp >= 0 {
			entity := s[i+amp+1:]
			if strings.TrimLeft(entity, "#0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ") == "" {
				// An entity cut short would show as text.
				at = i + amp
			}
		}
		l.safeAt(at)
	}
	return true
}

// template reads a template literal's text up to its end or its next ${.
func (l *tsxLexer) template() bool {
	s := l.src
	for l.i < len(s) {
		switch s[l.i] {
		case '\\':
			l.i += 2
		case '`':
			l.i++
			l.pop()
			l.value()
			l.safe()
			return true
		case '$':
			if l.i+1 == len(s) {
				return false
			}
			if s[l.i+1] == '{' {
				l.i += 2
				l.push(frameTemplateExpr, "")
				l.punct()
				return true
			}
			l.i++
		default:
			l.i++
		}
	}
	return false
}

// scanQuoted answers with the end of the string literal whose text starts at
// i, or -1 when s ends inside it.
func scanQuoted(s string, i int, quote byte) int {
	for ; i < len(s); i++ {
		switch s[i] {
		case '\\':
			i++
		case quote, '\n':
			return i + 1
		}
	}
	return -1
}

// scanRegex answers with the end of the regex literal whose body starts at i,
// -1 when s ends inside it, or -2 when a line ends first, so the / was
// division after all.
func scanRegex(s string, i int) int {
	class := false
	for ; i < len(s); i++ {
		switch s[i] {
		case '\\':
			i++
		case '[':
			class = true
		case ']':
			class = false
		case '/':
			if !class {
				return i + 1
			}
		case '\n':
			return -2
		}
	}
	return -1
}

func skipSpace(s string, i int) int {
	for i < len(s) && isSpace(s[i]) {
		i++
	}
	return i
}

func isSpace(c byte) bool { return c == ' ' || c == '\t' || c == '\n' || c == '\r' }

func isDigit(c byte) bool { return c >= '0' && c <= '9' }

func isIdentStart(c byte) bool {
	return c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c == '_' || c == '$' || c >= 0x80
}

func isIdentPart(c byte) bool { return isIdentStart(c) || isDigit(c) }
