package files

import (
	"iter"
	"os"
	"path"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

type step uint8

const (
	stepLiteral step = iota
	stepClass
	stepOne
	stepStar
	stepPlus
	stepSlash
	stepAnyPrefix
	stepSegments
	stepSomeNames
	stepAnyPlus
)

type element struct {
	step    step
	literal rune
	class   *charClass
}

type rule struct {
	negative bool
	anchored bool
	exact    bool
	never    bool
	program  []element
}

type verdict uint8

const (
	verdictNone verdict = iota
	verdictIgnored
	verdictUnignored
)

type matcher struct {
	rules []rule
}

func parseRules(texts []string) *matcher {
	m := &matcher{}

	for _, text := range texts {
		for line := range splitLines(text) {
			if r, ok := parseRule(line); ok {
				m.rules = append(m.rules, r)
			}
		}
	}

	return m
}

func splitLines(text string) iter.Seq[string] {
	return func(yield func(string) bool) {
		for line := range strings.SplitSeq(text, "\n") {
			line = strings.TrimSuffix(line, "\r")
			if line != "" && !yield(line) {
				return
			}
		}
	}
}

func (m *matcher) match(subject []rune) verdict {
	for i := len(m.rules) - 1; i >= 0; i-- {
		r := &m.rules[i]
		if r.matches(subject) {
			if r.negative {
				return verdictUnignored
			}

			return verdictIgnored
		}
	}

	return verdictNone
}

func validPath(p []rune) bool {
	if len(p) == 0 || p[0] == '/' {
		return false
	}

	if p[0] != '.' || len(p) == 1 {
		return p[0] != '.'
	}

	if p[1] == '/' {
		return false
	}

	if p[1] != '.' {
		return true
	}

	return len(p) != 2 && p[2] != '/'
}

func parseRule(line string) (rule, bool) {
	if strings.HasSuffix(line, `\`) && (len(line) == 1 || line[len(line)-2] != '\\') {
		return rule{}, false
	}

	body := strings.TrimPrefix(line, "\uFEFF")
	if strings.HasPrefix(body, "#") {
		return rule{}, false
	}

	var r rule

	if strings.HasPrefix(body, "!") {
		r.negative = true
		body = body[1:]
	}

	body = trimEnd(body)
	if body == "" {
		return rule{}, false
	}

	if strings.HasPrefix(body, `\!`) || strings.HasPrefix(body, `\#`) {
		body = body[1:]
	}

	r.compile(body)

	return r, true
}

func trimEnd(body string) string {
	end := len(body)

	for end > 0 && (body[end-1] == '\r' || body[end-1] == '\n') {
		end--
	}

	lineEnd := end

	for end > 0 && body[end-1] == ' ' {
		end--
	}

	if end == lineEnd {
		return body[:end]
	}

	backslashes := 0

	for backslashes < end && body[end-backslashes-1] == '\\' {
		backslashes++
	}

	if backslashes%2 == 1 {
		return body[:end-1] + " "
	}

	return body[:end]
}

type tokenKind uint8

const (
	tokenLiteral tokenKind = iota
	tokenStar
	tokenOne
	tokenSlash
	tokenClass
	tokenNever
)

type token struct {
	kind    tokenKind
	literal rune
	class   *charClass
}

func (r *rule) compile(body string) {
	pattern := body
	if len(pattern) >= 3 && pattern[0] == '/' && strings.Trim(pattern[1:], "*") == "" {
		pattern = "**"
	}

	tokens := foldStarRuns(tokenize(pattern))

	for _, t := range tokens {
		if t.kind == tokenNever {
			r.never = true

			return
		}
	}

	i := 0
	leadingSlash := len(tokens) > 0 && tokens[0].kind == tokenSlash
	if leadingSlash {
		i = 1
	}

	var program []element
	globbed := false

	for i+2 < len(tokens) && tokens[i].kind == tokenStar && tokens[i+1].kind == tokenStar && tokens[i+2].kind == tokenSlash {
		i += 3
		globbed = true
	}

	if globbed {
		program = append(program, element{step: stepAnyPrefix})
	}

	inner := strings.Contains(strings.TrimSuffix(pattern, "/"), "/")
	r.anchored = leadingSlash || globbed || inner

	rest := tokens[i:]

	for j := 0; j < len(rest); j++ {
		t := rest[j]

		switch t.kind {
		case tokenSlash:
			if j+2 < len(rest) && rest[j+1].kind == tokenStar && rest[j+2].kind == tokenStar &&
				(j+3 == len(rest) || rest[j+3].kind == tokenSlash) {
				switch {
				case j+3 == len(rest):
					program = append(program, element{step: stepSlash}, element{step: stepAnyPlus})
				case j+4 == len(rest):
					program = append(program, element{step: stepSomeNames})
				default:
					program = append(program, element{step: stepSegments})
				}

				j += 2

				continue
			}

			program = append(program, element{step: stepSlash})
		case tokenStar:
			if j == len(rest)-1 && j > 0 && rest[j-1].kind == tokenSlash {
				program = append(program, element{step: stepPlus})

				continue
			}

			program = append(program, element{step: stepStar})
		case tokenOne:
			program = append(program, element{step: stepOne})
		case tokenClass:
			program = append(program, element{step: stepClass, class: t.class})
		case tokenLiteral:
			program = append(program, element{step: stepLiteral, literal: canonical(t.literal)})
		case tokenNever:
			r.never = true

			return
		}
	}

	if len(program) == 0 || (leadingSlash && !globbed && len(rest) == 0) {
		r.never = true

		return
	}

	r.exact = program[len(program)-1].step == stepSlash
	r.program = program
}

func tokenize(pattern string) []token {
	runes := []rune(pattern)

	var tokens []token

	for i := 0; i < len(runes); {
		c := runes[i]

		switch c {
		case '\\':
			if i+1 >= len(runes) || (runes[i+1] == '/' && i+2 == len(runes)) {
				return append(tokens, token{kind: tokenNever})
			}

			tokens = append(tokens, token{kind: tokenLiteral, literal: runes[i+1]})
			i += 2
		case '[':
			cl, end, ok := scanBracket(runes, i)
			if !ok {
				return append(tokens, token{kind: tokenNever})
			}

			tokens = append(tokens, token{kind: tokenClass, class: cl})
			i = end + 1
		case '*':
			tokens = append(tokens, token{kind: tokenStar})
			i++
		case '?':
			tokens = append(tokens, token{kind: tokenOne})
			i++
		case '/':
			tokens = append(tokens, token{kind: tokenSlash})
			i++
		default:
			tokens = append(tokens, token{kind: tokenLiteral, literal: c})
			i++
		}
	}

	return tokens
}

func foldStarRuns(tokens []token) []token {
	out := tokens[:0:0]

	for i := 0; i < len(tokens); {
		if tokens[i].kind != tokenStar {
			out = append(out, tokens[i])
			i++

			continue
		}

		end := i

		for end < len(tokens) && tokens[end].kind == tokenStar {
			end++
		}

		run := end - i
		fills := (i == 0 || tokens[i-1].kind == tokenSlash) && (end == len(tokens) || tokens[end].kind == tokenSlash)
		if run >= 3 && fills {
			run = 2
		}

		for range run {
			out = append(out, token{kind: tokenStar})
		}

		i = end
	}

	return out
}

type runeSpan struct{ lo, hi rune }

type charClass struct {
	negated bool
	spans   []runeSpan
}

func posixClass(name string) ([]runeSpan, bool) {
	switch name {
	case "alnum":
		return []runeSpan{{'0', '9'}, {'A', 'Z'}, {'a', 'z'}}, true
	case "alpha":
		return []runeSpan{{'A', 'Z'}, {'a', 'z'}}, true
	case "blank":
		return []runeSpan{{' ', ' '}, {'\t', '\t'}}, true
	case "cntrl":
		return []runeSpan{{0, 0x1f}, {0x7f, 0x7f}}, true
	case "digit":
		return []runeSpan{{'0', '9'}}, true
	case "graph":
		return []runeSpan{{'!', '.'}, {'0', '~'}}, true
	case "lower":
		return []runeSpan{{'a', 'z'}}, true
	case "print":
		return []runeSpan{{' ', '.'}, {'0', '~'}}, true
	case "punct":
		return []runeSpan{{'!', '.'}, {':', '@'}, {'[', '`'}, {'{', '~'}}, true
	case "space":
		return []runeSpan{{' ', ' '}, {'\t', '\t'}, {'\n', '\n'}, {'\r', '\r'}}, true
	case "upper":
		return []runeSpan{{'A', 'Z'}}, true
	case "xdigit":
		return []runeSpan{{'0', '9'}, {'A', 'F'}, {'a', 'f'}}, true
	default:
		return nil, false
	}
}

func scanBracket(runes []rune, start int) (*charClass, int, bool) {
	cl := &charClass{}
	i := start + 1

	if i < len(runes) && (runes[i] == '!' || runes[i] == '^') {
		cl.negated = true
		i++
	}

	var prev rune
	hasPrev := false

	for {
		if i >= len(runes) {
			return nil, 0, false
		}

		c := runes[i]

		switch {
		case c == '\\':
			if i+1 >= len(runes) {
				return nil, 0, false
			}

			escaped := runes[i+1]
			cl.spans = append(cl.spans, runeSpan{escaped, escaped})
			prev, hasPrev = escaped, true
			i++
		case c == '-' && hasPrev && i+1 < len(runes) && runes[i+1] != ']':
			i++
			to := runes[i]

			if to == '\\' && i+1 < len(runes) {
				i++
				to = runes[i]
			}

			if prev <= to {
				cl.spans = append(cl.spans, runeSpan{prev, to})
			}

			hasPrev = false
		case c == '[' && i+1 < len(runes) && runes[i+1] == ':':
			nameStart := i + 2
			end := nameStart

			for end < len(runes) && runes[end] != ']' {
				end++
			}

			if end == len(runes) {
				return nil, 0, false
			}

			if end > nameStart && runes[end-1] == ':' {
				spans, known := posixClass(string(runes[nameStart : end-1]))
				if !known {
					return nil, 0, false
				}

				cl.spans = append(cl.spans, spans...)
				hasPrev = false
				i = end
			} else {
				cl.spans = append(cl.spans, runeSpan{'[', '['})
				prev, hasPrev = '[', true
			}
		default:
			cl.spans = append(cl.spans, runeSpan{c, c})
			prev, hasPrev = c, true
		}

		i++

		if i < len(runes) && runes[i] == ']' {
			return cl, i, true
		}
	}
}

func (cl *charClass) matches(c rune) bool {
	if c == '/' {
		return false
	}

	found := false

	for variant := c; ; {
		if canonical(variant) == c && cl.contains(variant) {
			found = true

			break
		}

		variant = unicode.SimpleFold(variant)
		if variant == c {
			break
		}
	}

	return found != cl.negated
}

func (cl *charClass) contains(c rune) bool {
	for _, s := range cl.spans {
		if s.lo <= c && c <= s.hi {
			return true
		}
	}

	return false
}

func canonical(c rune) rune {
	upper := unicode.ToUpper(c)
	if c >= utf8.RuneSelf && upper < utf8.RuneSelf {
		return c
	}

	return upper
}

func isLineTerminator(c rune) bool {
	return c == '\n' || c == '\r' || c == '\u2028' || c == '\u2029'
}

func (r *rule) matches(s []rune) bool {
	if r.never {
		return false
	}

	if r.run(0, s, 0) {
		return true
	}

	if r.anchored {
		return false
	}

	for pos, c := range s {
		if c == '/' && r.run(0, s, pos+1) {
			return true
		}
	}

	return false
}

func (r *rule) run(at int, s []rune, pos int) bool {
	if at == len(r.program) {
		if r.exact {
			return pos == len(s)
		}

		return pos == len(s) || (pos == len(s)-1 && s[pos] == '/')
	}

	e := &r.program[at]

	switch e.step {
	case stepLiteral:
		return pos < len(s) && s[pos] == e.literal && r.run(at+1, s, pos+1)
	case stepClass:
		return pos < len(s) && e.class.matches(s[pos]) && r.run(at+1, s, pos+1)
	case stepOne:
		return pos < len(s) && s[pos] != '/' && r.run(at+1, s, pos+1)
	case stepSlash:
		return pos < len(s) && s[pos] == '/' && r.run(at+1, s, pos+1)
	case stepStar, stepPlus:
		least := 0
		if e.step == stepPlus {
			least = 1
		}

		end := pos

		for end < len(s) && s[end] != '/' {
			end++
		}

		for k := end; k >= pos+least; k-- {
			if r.run(at+1, s, k) {
				return true
			}
		}

		return false
	case stepAnyPrefix:
		if r.run(at+1, s, pos) {
			return true
		}

		for j := pos; j < len(s) && !isLineTerminator(s[j]); j++ {
			if s[j] == '/' && r.run(at+1, s, j+1) {
				return true
			}
		}

		return false
	case stepSegments, stepSomeNames:
		if e.step == stepSegments && r.run(at+1, s, pos) {
			return true
		}

		return r.names(at, s, pos)
	case stepAnyPlus:
		for k := pos + 1; k <= len(s) && !isLineTerminator(s[k-1]); k++ {
			if r.run(at+1, s, k) {
				return true
			}
		}

		return false
	}

	return false
}

func (r *rule) names(at int, s []rune, pos int) bool {
	if pos >= len(s) || s[pos] != '/' {
		return false
	}

	for k := pos + 1; k < len(s) && s[k] != '/'; k++ {
		if r.run(at+1, s, k+1) {
			return true
		}

		if r.names(at, s, k+1) {
			return true
		}
	}

	return false
}

type layer struct {
	matcher *matcher
	start   int
	ignored bool
}

func layersAbove(rootFS *os.Root, dir string) []layer {
	if dir == "" {
		return nil
	}

	var layers []layer
	folder := ""

	for name := range strings.SplitSeq(dir, "/") {
		layers = withIgnoreFiles(rootFS, layers, folder)
		child := name
		if folder != "" {
			child = folder + "/" + name
		}

		_, layers = judge(layers, child, true)
		folder = child
	}

	return layers
}

func withIgnoreFiles(rootFS *os.Root, layers []layer, dir string) []layer {
	sources := []string{path.Join(dir, ".gitignore")}
	if dir == "" {
		sources = append(sources, ".git/info/exclude")
	}

	var texts []string

	for _, source := range sources {
		if text, err := rootFS.ReadFile(source); err == nil {
			texts = append(texts, decodeUTF8(string(text)))
		}
	}

	if len(texts) == 0 {
		return layers
	}

	start := 0
	if dir != "" {
		start = utf8.RuneCountInString(dir) + 1
	}

	return append(slices.Clip(layers), layer{matcher: parseRules(texts), start: start})
}

func judge(layers []layer, relPath string, isDir bool) (bool, []layer) {
	subject := make([]rune, 0, len(relPath)+1)

	for _, c := range relPath {
		subject = append(subject, canonical(c))
	}

	if isDir {
		subject = append(subject, '/')
	}

	ignored := false

	var below []layer

	for i, l := range layers {
		tail := subject[l.start:]
		if !validPath(tail) {
			continue
		}

		v := verdictIgnored
		if !l.ignored {
			v = l.matcher.match(tail)
		}

		switch v {
		case verdictNone:
		case verdictIgnored:
			ignored = true
		case verdictUnignored:
			ignored = false
		}

		if isDir && v == verdictIgnored && !l.ignored {
			if below == nil {
				below = slices.Clone(layers)
			}

			below[i].ignored = true
		}
	}

	if below == nil {
		return ignored, layers
	}

	return ignored, below
}
