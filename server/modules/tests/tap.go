package tests

import (
	"bufio"
	"io"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

var (
	tapResult    = regexp.MustCompile(`^(not )?ok\b(?: +\d+)?(?: +- +| +)?(.*)$`)
	tapDirective = regexp.MustCompile(`(?i)\s+#\s*(skip|todo)\b.*$`)
	tapThrown    = regexp.MustCompile(`^\w*Error\b.*: `)
	tapKey       = regexp.MustCompile(`^([\w-]+):(?: (.*))?$`)
)

type tapTest struct {
	depth  int
	name   string
	failed bool
	skip   bool
	said   []string
	notes  map[string]string
	raw    []string
}

func readTAP(in io.Reader, src source) (report, error) {
	var (
		r       report
		names   []string
		said    = map[int][]string{}
		inner   = map[int]*struct{ any, failed bool }{}
		pending *tapTest
		yaml    bool
		key     string
		block   = -1
	)
	end := func() {
		t := pending
		if t == nil {
			return
		}
		pending, yaml, key, block = nil, false, "", -1
		under := inner[t.depth+1]
		delete(inner, t.depth+1)
		if inner[t.depth] == nil {
			inner[t.depth] = &struct{ any, failed bool }{}
		}
		inner[t.depth].any = true
		inner[t.depth].failed = inner[t.depth].failed || t.failed && !t.skip

		name := strings.Join(append(names[:min(t.depth, len(names)):min(t.depth, len(names))], t.name), " > ")
		at, line, column, located := src.place(t.notes["location"])
		switch {
		case t.skip:
			r.tests = append(r.tests, tested{suite: at, name: name, outcome: Skipped})
			return
		case under != nil && (!t.failed || under.failed):
			return
		case !t.failed:
			r.tests = append(r.tests, tested{suite: at, name: name, outcome: Passed, file: t.depth == 0 && src.has(src.local(t.name))})
			return
		}

		f := failure{kind: Test, suite: at, name: name, file: at, line: line, column: column}
		f.message = append(lines(t.notes["error"]), t.said...)
		if src.whole {
			f.message = slices.Concat(t.raw, t.said)
		} else {
			f.left = len(t.raw) - len(lines(t.notes["error"]))
		}
		if file, line, column, ok := src.place(t.notes["stack"]); ok {
			f.file, f.line, f.column = file, line, column
		}
		if located && src.local(t.name) == at {
			f.kind, f.name = Ran, ""
			// Of a file that did not load node says that it failed, and
			// what it printed says why.
			if thrown := slices.IndexFunc(t.said, tapThrown.MatchString); thrown >= 0 {
				f.says = t.said[thrown]
			}
		} else {
			r.tests = append(r.tests, tested{suite: at, name: name, outcome: Failed})
		}
		r.failures = append(r.failures, f)
	}

	rows := bufio.NewScanner(in)
	rows.Buffer(nil, 1<<24)
	for rows.Scan() {
		text := strings.TrimLeft(rows.Text(), " ")
		indent := len(rows.Text()) - len(text)
		depth := indent / 4

		if pending != nil && yaml && text == "" {
			if block >= 0 {
				pending.raw = append(pending.raw, "")
				pending.notes[key] += "\n"
			}
			continue
		}
		if pending != nil && indent >= pending.depth*4+2 {
			body := rows.Text()[pending.depth*4+2:]
			switch found := tapKey.FindStringSubmatch(body); {
			case !yaml && text == "---":
				yaml = true
				continue
			case !yaml:
			case text == "..." && indent == pending.depth*4+2:
				end()
				continue
			case block >= 0 && (strings.TrimSpace(body) == "" || len(body)-len(strings.TrimLeft(body, " ")) >= block):
				pending.raw = append(pending.raw, body)
				pending.notes[key] += strings.TrimPrefix(body, strings.Repeat(" ", block)) + "\n"
				continue
			case found != nil:
				pending.raw = append(pending.raw, body)
				key, block = found[1], -1
				switch value := found[2]; {
				case strings.HasPrefix(value, "|"), strings.HasPrefix(value, ">"):
					block = 2
				case len(value) > 1 && value[0] == '\'' && value[len(value)-1] == '\'':
					pending.notes[key] = strings.ReplaceAll(value[1:len(value)-1], "''", "'")
				case len(value) > 1 && value[0] == '"':
					pending.notes[key], _ = strconv.Unquote(value)
				default:
					pending.notes[key] = value
				}
				continue
			default:
				pending.raw = append(pending.raw, body)
				continue
			}
		}
		end()

		switch found := tapResult.FindStringSubmatch(text); {
		case strings.HasPrefix(text, "# Subtest: "):
			for len(names) <= depth {
				names = append(names, "")
			}
			names = names[:depth+1]
			names[depth] = unescape(strings.TrimPrefix(text, "# Subtest: "))
		case strings.HasPrefix(text, "#"):
			said[depth] = append(said[depth], strings.TrimPrefix(strings.TrimPrefix(text, "#"), " "))
		case found != nil:
			directive := tapDirective.FindString(found[2])
			pending = &tapTest{
				depth:  depth,
				name:   unescape(strings.TrimSuffix(found[2], directive)),
				failed: found[1] != "",
				skip:   directive != "",
				said:   said[depth],
				notes:  map[string]string{},
			}
			for at := range said {
				if at >= depth {
					delete(said, at)
				}
			}
		}
	}
	end()
	return r, rows.Err()
}

func unescape(name string) string {
	return strings.NewReplacer(`\#`, "#", `\\`, `\`).Replace(name)
}
