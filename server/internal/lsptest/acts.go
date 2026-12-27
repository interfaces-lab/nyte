package lsptest

import (
	"bufio"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

// With NYTE_TEST_ACTS the fake server offers to change code, each in one of
// the ways gopls hands an edit over. What it offers is read off the line a
// range starts on:
//
//	whole lines         Extract function, which it resolves to an edit: the lines become def newFunction at the end of the file, and call newFunction stands for them
//	use <name>          Extract variable, with its edit: def newVar goes before the line, which then uses it; and the same for every line that uses the name, as Extract <n> occurrences of <name>, when several do
//	call <name>         Inline call to <name>, which it resolves to an edit that leaves spaces at the end of the line; a call of stubborn it resolves to a command that fails
//	def <name>          Add test for <name>, with its edit, which writes def Test<name> at the end of the file with spaces after it; and Move declaration <name>, a command that asks for a file and sends its edit while it runs: the line goes to the end of that file, with spaces after it, and the file is made when it is not there. def disabled is listed as disabled, and nowhere in the file's name fails the command
//	class <name>        Add methods to <name>, a command that asks for an interface by a name it looks up, as <folder>.<Class>, and sends an edit that adds is <interface>
//
// Formatting a file removes the space that ends a line, and with
// NYTE_TEST_GOFMT puts an empty line between two def lines, written \n
// whatever the file's line breaks are, as gofmt does. An edit it sends is
// one the client may refuse, and then the command fails with the reason.
//
// Told what it finds at a place, it offers fixes, with their edits: for a
// use of what nothing declares, Declare <name> and Remove the use of <name>;
// for a warn line, Remove the warning, but only once gopls.diagnose_files has
// been run for the file, as gopls has an analyzer's fix only then; for a note
// line none. A class with a line lacks <Name> has finding 2420 at its name,
// as tsc has for a class that lacks a member of an interface, and the fix
// for it writes is <Name> in place of the line. All the warn lines it is
// told of are removed by Fix all, which is source.fixAll and
// source.fixAll.ts, and a file's second import of a path by Organize
// Imports, which is source.organizeImports and source.organizeImports.ts. An
// edit of use stale is stamped with a version the file never had.
//
// A file go.mod is a manifest: its lines require <name> <version> are what
// it depends on. gopls.check_upgrades has it find that each can be upgraded
// to v9, which it publishes for the manifest when gopls.diagnose_files is
// next run, with the fix Upgrade to v9. gopls.upgrade_dependency writes the
// version given into the line and a line for it into go.sum, and gopls.tidy
// removes the lines of a name that begins with unused from both. Either
// sends go.sum's change with the manifest's when it is shown go.sum, and
// writes go.sum itself when it is not. A version v0 is refused, and so is
// any version with offline in the server's NYTE_TEST_NET. The name hang never
// answers until it is told to stop, and then first sends an edit.
// gopls.vulncheck answers with the file NYTE_TEST_VULNS names.
type acting struct {
	Method string         `json:"method"`
	ID     jsontext.Value `json:"id"`
	Params struct {
		TextDocument struct {
			URI string `json:"uri"`
		} `json:"textDocument"`
		Range   span `json:"range"`
		Context struct {
			Only        []string `json:"only"`
			Diagnostics []struct {
				Range   span           `json:"range"`
				Code    jsontext.Value `json:"code"`
				Source  string         `json:"source"`
				Message string         `json:"message"`
			} `json:"diagnostics"`
		} `json:"context"`
		Kind      string `json:"kind"`
		Title     string `json:"title"`
		Data      *spot  `json:"data"`
		Command   string `json:"command"`
		Arguments []struct {
			Location spot     `json:"Location"`
			URI      string   `json:"URI"`
			URIs     []string `json:"URIs"`
			Files    []string `json:"Files"`
			Get      []string `json:"GoCmdArgs"`
		} `json:"arguments"`
		Answers []formAnswer `json:"formAnswers"`
		Query   string       `json:"query"`
	} `json:"params"`
}

// held is what acts answers with for a request it will answer later.
var held = new(int)

// fixing is what the fake has been brought to since it started: the files
// it was told to finish checking, whether it looked for upgrades, and the
// request it is holding.
var fixing = struct {
	settled  map[string]bool
	upgrades bool
	hung     jsontext.Value
}{settled: map[string]bool{}}

// lacking is the findings of the classes that lack an interface's members.
func (f *fake) lacking(file string) []any {
	var found []any
	class := -1
	lines := strings.Split(f.text(file), "\n")
	for n, line := range lines {
		if strings.HasPrefix(line, "class ") {
			class = n
		}
		if name, ok := strings.CutPrefix(line, "  lacks "); ok && class >= 0 {
			found = append(found, map[string]any{"range": span{Start: point{class, len("class ")}, End: point{class, len(lines[class])}}, "severity": 1, "code": 2420, "source": "fake", "message": "Class incorrectly implements interface '" + name + "'."})
		}
	}
	return found
}

type formAnswer struct {
	ID    string `json:"id"`
	Value string `json:"value"`
}

func fileOf(uri string) string {
	parsed, _ := url.Parse(uri)
	return parsed.Path
}

func replace(uri string, edits ...any) map[string]any {
	return map[string]any{"textDocument": map[string]any{"uri": uri, "version": nil}, "edits": edits}
}

func textEdit(fromLine, fromCharacter, toLine, toCharacter int, text string) map[string]any {
	return map[string]any{"range": span{Start: point{fromLine, fromCharacter}, End: point{toLine, toCharacter}}, "newText": text}
}

// acts answers the requests that change code. It reads the client's answer
// to an edit it sends from reader.
func (f *fake) acts(body []byte, reader *bufio.Reader, write func(...map[string]any)) (result any, failure string, handled bool) {
	var m acting
	if os.Getenv("NYTE_TEST_ACTS") == "" || json.Unmarshal(body, &m) != nil {
		return nil, "", false
	}
	p := m.Params
	uri := p.TextDocument.URI
	if len(p.Arguments) > 0 {
		uri = p.Arguments[0].Location.URI
	}
	file := fileOf(uri)
	lines := strings.Split(f.text(file), "\n")
	sentWithResult := false
	// send has the client apply an edit, and answers with why it did not.
	send := func(changes ...any) string {
		apply := map[string]any{"id": "edit", "method": "workspace/applyEdit", "params": map[string]any{"edit": map[string]any{"documentChanges": changes}}}
		if os.Getenv("NYTE_TEST_RUSH_EDIT") != "" {
			write(apply, map[string]any{"id": m.ID, "result": nil})
			sentWithResult = true
			return ""
		}
		write(apply)
		for {
			answer, err := frame(reader)
			if err != nil {
				return err.Error()
			}
			var said struct {
				ID     string `json:"id"`
				Result *struct {
					Applied bool   `json:"applied"`
					Reason  string `json:"failureReason"`
				} `json:"result"`
			}
			if json.Unmarshal(answer, &said) != nil || said.ID != "edit" || said.Result == nil {
				continue
			}
			if !said.Result.Applied {
				return "edits not applied because of " + said.Result.Reason
			}
			return ""
		}
	}
	answer := func(id string) (string, bool) {
		at := slices.IndexFunc(p.Answers, func(a formAnswer) bool { return a.ID == id })
		if at < 0 {
			return "", false
		}
		return p.Answers[at].Value, true
	}
	asked := map[string]any{"command": p.Command, "arguments": jsontext.Value(sentArguments(body))}

	switch m.Method {
	case "$/cancelRequest":
		if fixing.hung != nil {
			root, _ := os.Getwd()
			_ = send(replace((&url.URL{Scheme: "file", Path: filepath.Join(root, "go.mod")}).String(), textEdit(0, 0, 0, 0, "written after it was told to stop\n")))
			write(map[string]any{"id": fixing.hung, "error": map[string]any{"code": -32800, "message": "context canceled"}})
			fixing.hung = nil
		}
		return nil, "", true

	case "textDocument/codeAction":
		from := p.Range.Start.Line
		verb, name, _ := strings.Cut(strings.TrimPrefix(lines[from], "  "), " ")
		where := spot{URI: uri, Range: p.Range}
		var offered []map[string]any
		// What it is told it finds, it offers to fix.
		var warned []any
		for _, told := range p.Context.Diagnostics {
			line := told.Range.Start.Line
			remove := map[string]any{"documentChanges": []any{replace(uri, textEdit(line, 0, line+1, 0, ""))}}
			switch code := strings.Trim(string(told.Code), `"`); {
			case code == "undefined":
				missing := strings.TrimPrefix(told.Message, "undefined: ")
				offered = append(offered,
					map[string]any{"title": "Declare " + missing, "kind": "quickfix", "diagnostics": []any{told}, "edit": map[string]any{"documentChanges": []any{replace(uri, textEdit(0, 0, 0, 0, "def "+missing+"\n"))}}},
					map[string]any{"title": "Remove the use of " + missing, "kind": "quickfix", "diagnostics": []any{told}, "edit": remove},
				)
			case code == "warned" && fixing.settled[file]:
				offered = append(offered, map[string]any{"title": "Remove the warning", "kind": "quickfix", "diagnostics": []any{told}, "edit": remove})
				warned = append(warned, textEdit(line, 0, line+1, 0, ""))
			case code == "2420":
				for n, text := range lines {
					if lacked, ok := strings.CutPrefix(text, "  lacks "); ok && n > line && strings.Contains(told.Message, "'"+lacked+"'") {
						offered = append(offered, map[string]any{"title": "Implement interface '" + lacked + "'", "kind": "quickfix", "diagnostics": []any{told}, "edit": map[string]any{"documentChanges": []any{replace(uri, textEdit(n, 0, n, len(text), "    is "+lacked))}}})
					}
				}
			case told.Source == "upgrade available":
				required := strings.Fields(lines[line])[1]
				offered = append(offered, map[string]any{"title": "Upgrade to v9", "kind": "quickfix", "diagnostics": []any{told}, "edit": map[string]any{}, "command": map[string]any{"title": "Upgrade to v9", "command": "gopls.upgrade_dependency", "arguments": []any{map[string]any{"URI": uri, "GoCmdArgs": []string{required + "@v9"}}}}})
			}
		}
		// The kinds for a whole file are named as the TypeScript servers
		// name theirs in a file of theirs.
		whole := ""
		if filepath.Ext(file) == ".ts" {
			whole = ".ts"
		}
		if len(warned) > 0 {
			offered = append(offered, map[string]any{"title": "Fix all", "kind": "source.fixAll" + whole, "edit": map[string]any{"documentChanges": []any{replace(uri, warned...)}}})
		}
		var again []any
		imported := map[string]bool{}
		for n, text := range lines {
			if strings.HasPrefix(text, "import ") && imported[text] {
				again = append(again, textEdit(n, 0, n+1, 0, ""))
			}
			imported[text] = true
		}
		if len(again) > 0 {
			offered = append(offered, map[string]any{"title": "Organize Imports", "kind": "source.organizeImports" + whole, "edit": map[string]any{"documentChanges": []any{replace(uri, again...)}}})
		}
		if name == "stale" && verb == "use" {
			offered = append(offered, map[string]any{"title": "Extract variable", "kind": "refactor.extract.variable", "edit": map[string]any{"documentChanges": []any{map[string]any{"textDocument": map[string]any{"uri": uri, "version": 0}, "edits": []any{textEdit(from, 0, from, 0, "def newVar\n")}}}}})
			verb = ""
		}
		switch {
		case p.Range.End.Line > from && p.Range.Start.Character == 0 && p.Range.End.Character == 0:
			offered = append(offered, map[string]any{"title": "Extract function", "kind": "refactor.extract.function", "data": where})
		case verb == "use":
			var same []any
			for n, line := range lines {
				if strings.TrimPrefix(line, "  ") == "use "+name {
					same = append(same, textEdit(n, len(line)-len(name), n, len(line), "newVar"))
				}
			}
			declare := textEdit(from, 0, from, 0, "def newVar\n")
			one := textEdit(from, len(lines[from])-len(name), from, len(lines[from]), "newVar")
			offered = append(offered, map[string]any{"title": "Extract variable", "kind": "refactor.extract.variable", "edit": map[string]any{"documentChanges": []any{replace(uri, declare, one)}}})
			if len(same) > 1 {
				offered = append(offered, map[string]any{"title": "Extract " + string(rune('0'+len(same))) + " occurrences of " + name, "kind": "refactor.extract.variable-all", "edit": map[string]any{"documentChanges": []any{replace(uri, append([]any{declare}, same...)...)}}})
			}
		case verb == "call":
			offered = append(offered, map[string]any{"title": "Inline call to " + name, "kind": "refactor.inline.call", "data": where})
		case verb == "def" && name == "disabled":
			offered = append(offered, map[string]any{"title": "Move declaration disabled", "kind": "refactor.move.moveDeclaration", "disabled": map[string]string{"reason": "a declaration named disabled stays"}})
		case verb == "def":
			offered = append(offered, map[string]any{"title": "Add test for " + name, "kind": "source.addTest", "edit": map[string]any{"documentChanges": []any{replace(uri, textEdit(len(lines)-1, 0, len(lines)-1, 0, "def Test"+name+"  \n"))}}})
			offered = append(offered, map[string]any{"title": "Move declaration " + name, "kind": "refactor.move.moveDeclaration", "command": map[string]any{"title": "Move declaration " + name, "command": "gopls.move_declaration", "arguments": []any{map[string]any{"Location": where}}}})
		case verb == "class":
			offered = append(offered, map[string]any{"title": "Add methods to " + name, "kind": "refactor.rewrite.implementInterface", "command": map[string]any{"title": "Add methods to " + name, "command": "gopls.implement_interface", "arguments": []any{map[string]any{"Location": where}}}})
		}
		offered = slices.DeleteFunc(offered, func(action map[string]any) bool {
			kind := action["kind"].(string)
			return p.Context.Only != nil && !slices.ContainsFunc(p.Context.Only, func(only string) bool { return only == "" || kind == only || strings.HasPrefix(kind, only+".") })
		})
		return offered, "", true

	case "codeAction/resolve":
		at := p.Data.Range
		file, uri = fileOf(p.Data.URI), p.Data.URI
		lines = strings.Split(f.text(file), "\n")
		resolved := map[string]any{"title": p.Title, "kind": p.Kind}
		switch {
		case p.Kind == "refactor.extract.function":
			body := strings.Join(lines[at.Start.Line:at.End.Line], "\n") + "\n"
			last := point{len(lines) - 1, len(lines[len(lines)-1])}
			resolved["edit"] = map[string]any{"documentChanges": []any{replace(uri,
				textEdit(at.Start.Line, 0, at.End.Line, 0, "call newFunction\n"),
				textEdit(last.Line, last.Character, last.Line, last.Character, "def newFunction\n"+body),
			)}}
		case strings.HasSuffix(lines[at.Start.Line], " stubborn"):
			resolved["command"] = map[string]any{"title": p.Title, "command": "gopls.apply_fix", "arguments": []any{map[string]any{"Location": p.Data}}}
		default:
			_, name, _ := strings.Cut(strings.TrimPrefix(lines[at.Start.Line], "  "), " ")
			resolved["edit"] = map[string]any{"documentChanges": []any{replace(uri, textEdit(at.Start.Line, 0, at.Start.Line, len(lines[at.Start.Line]), "use "+name+"  "))}}
		}
		return resolved, "", true

	case "textDocument/formatting":
		edits := []any{}
		for n, line := range lines {
			if trimmed := strings.TrimRight(line, " "); trimmed != line {
				edits = append(edits, textEdit(n, len(trimmed), n, len(line), ""))
			}
			if os.Getenv("NYTE_TEST_GOFMT") != "" && n > 0 && strings.HasPrefix(line, "def ") && strings.HasPrefix(lines[n-1], "def ") {
				edits = append(edits, textEdit(n, 0, n, 0, "\n"))
			}
		}
		return edits, "", true

	case "interactive/listEnum":
		root, _ := os.Getwd()
		found := []any{}
		_ = filepath.WalkDir(root, func(path string, entry os.DirEntry, _ error) error {
			if entry.IsDir() || filepath.Ext(path) != ".go" {
				return nil
			}
			for _, w := range f.words(path) {
				if w.verb == "class" && strings.Contains(w.name, p.Query) {
					found = append(found, map[string]string{"value": filepath.Base(filepath.Dir(path)) + "." + w.name})
				}
			}
			return nil
		})
		return found, "", true

	case "command/resolve", "workspace/executeCommand":
		running := m.Method == "workspace/executeCommand"
		from := p.Arguments[0].Location.Range.Start.Line
		// A manifest's commands name it, and what goes with it is beside it.
		manifest := p.Arguments[0].URI
		if len(p.Arguments[0].URIs) > 0 {
			manifest = p.Arguments[0].URIs[0]
		}
		sums := strings.TrimSuffix(manifest, "go.mod") + "go.sum"
		summed, shown := f.open[fileOf(sums)]
		if !shown {
			onDisk, _ := os.ReadFile(fileOf(sums))
			summed = string(onDisk)
		}
		required := strings.Split(f.text(fileOf(manifest)), "\n")
		// depend sends what a command does to the manifest and to go.sum,
		// or writes go.sum itself when it is not shown it.
		depend := func(edits []any, sum string) (any, string, bool) {
			changes := []any{replace(manifest, edits...)}
			if had := strings.Split(summed, "\n"); shown {
				changes = append(changes, replace(sums, textEdit(0, 0, len(had)-1, len(had[len(had)-1]), sum)))
			} else {
				_ = os.WriteFile(fileOf(sums), []byte(sum), 0o644)
			}
			refusal := send(changes...)
			if sentWithResult {
				return held, "", true
			}
			return nil, refusal, true
		}
		if slices.Contains([]string{"gopls.diagnose_files", "gopls.check_upgrades", "gopls.vulncheck", "gopls.upgrade_dependency", "gopls.tidy"}, p.Command) && !running {
			return asked, "", true
		}
		switch p.Command {
		case "gopls.diagnose_files":
			for _, checked := range p.Arguments[0].Files {
				fixing.settled[fileOf(checked)] = true
			}
			root, _ := os.Getwd()
			if _, shown := f.open[filepath.Join(root, "go.mod")]; fixing.upgrades && shown {
				found := []any{}
				for n, line := range strings.Split(f.text(filepath.Join(root, "go.mod")), "\n") {
					if fields := strings.Fields(line); len(fields) == 3 && fields[0] == "require" && fields[2] != "v9" {
						found = append(found, map[string]any{"range": span{Start: point{n, len("require ")}, End: point{n, len(line)}}, "severity": 3, "source": "upgrade available", "message": fields[1] + " can be upgraded"})
					}
				}
				write(map[string]any{"method": "textDocument/publishDiagnostics", "params": map[string]any{"uri": (&url.URL{Scheme: "file", Path: filepath.Join(root, "go.mod")}).String(), "diagnostics": found}})
			}
			return nil, "", true
		case "gopls.check_upgrades":
			if strings.Contains(os.Getenv("NYTE_TEST_NET"), "offline") {
				return nil, "err: exit status 1: stderr: go: module lookup disabled by GOPROXY=off", true
			}
			fixing.upgrades = true
			return nil, "", true
		case "gopls.vulncheck":
			found, err := os.ReadFile(os.Getenv("NYTE_TEST_VULNS"))
			if err != nil {
				return nil, "failed to run govulncheck: creating client: no database", true
			}
			return jsontext.Value(found), "", true
		case "gopls.upgrade_dependency":
			wanted, version, _ := strings.Cut(p.Arguments[0].Get[0], "@")
			switch {
			case wanted == "hang":
				fixing.hung = m.ID
				if log := os.Getenv("NYTE_TEST_HUNG"); log != "" {
					_ = os.WriteFile(log, []byte("held\n"), 0o644)
				}
				return held, "", true
			case version == "v0" || strings.Contains(os.Getenv("NYTE_TEST_NET"), "offline"):
				return nil, "err: exit status 1: stderr: go: " + wanted + "@" + version + ": unknown revision " + version, true
			}
			for n, line := range required {
				if fields := strings.Fields(line); len(fields) == 3 && fields[1] == wanted {
					if fields[2] == version {
						return nil, "", true
					}
					return depend([]any{textEdit(n, 0, n, len(line), "require "+wanted+" "+version)}, summed+wanted+" "+version+" h1:fake\n")
				}
			}
			return nil, "go.mod does not require " + wanted, true
		case "gopls.tidy":
			var edits []any
			for n, line := range required {
				if strings.HasPrefix(line, "require unused") {
					edits = append(edits, textEdit(n, 0, n+1, 0, ""))
				}
			}
			var kept []string
			for line := range strings.SplitSeq(summed, "\n") {
				if !strings.HasPrefix(line, "unused") {
					kept = append(kept, line)
				}
			}
			if len(edits) == 0 {
				return nil, "", true
			}
			return depend(edits, strings.Join(kept, "\n"))
		case "gopls.apply_fix":
			if running {
				return nil, "cannot inline call to stubborn because its body is not at hand", true
			}
		case "gopls.move_declaration":
			to, given := answer("file")
			field := map[string]any{"id": "file", "description": "destination file uri for the moved declaration", "type": map[string]any{"kind": "file"}, "required": true}
			switch {
			case !given && running:
				return nil, "internal error, command requires additional information: waiting for an answer", true
			case !given:
				asked["formFields"] = []any{field}
				return asked, "", true
			case filepath.Ext(to) != filepath.Ext(file):
				field["error"] = "destination file must be a " + strings.TrimPrefix(filepath.Ext(file), ".") + " file"
				asked["formFields"] = []any{field}
				return asked, "", true
			case strings.Contains(to, "nowhere"):
				return nil, "could not resolve destination package", true
			}
			if running {
				var changes []any
				into := point{}
				if text, err := os.ReadFile(fileOf(to)); err == nil {
					had := strings.Split(string(text), "\n")
					into = point{len(had) - 1, len(had[len(had)-1])}
				} else {
					changes = append(changes, map[string]any{"kind": "create", "uri": to})
				}
				changes = append(changes,
					replace(to, textEdit(into.Line, into.Character, into.Line, into.Character, lines[from]+"  \n")),
					replace(uri, textEdit(from, 0, from+1, 0, "")),
				)
				if refused := send(changes...); refused != "" {
					return nil, refused, true
				}
				return nil, "", true
			}
		case "gopls.implement_interface":
			to, given := answer("interface")
			field := map[string]any{"id": "interface", "description": "fully qualified interface identifier", "type": map[string]any{"kind": "lazyEnum", "source": "workspaceSymbol", "config": map[string]any{"Kinds": []int{11}}}, "required": true, "default": "error"}
			switch {
			case !given && running:
				return nil, "internal error, command requires additional information: waiting for an answer", true
			case !given:
				asked["formFields"] = []any{field}
				return asked, "", true
			case !strings.Contains(to, "."):
				field["error"] = "invalid type name \"" + to + "\""
				asked["formFields"] = []any{field}
				return asked, "", true
			}
			// An interface named Pair is implemented for two types, which
			// are asked for one after the other, and one named Generic for
			// one.
			var arguments []string
			numbered := func(n int) string {
				if n == 0 {
					return "typeParam"
				}
				return "typeParam" + strconv.Itoa(n)
			}
			for n := range strings.Count(to, "Pair")*2 + strings.Count(to, "Generic") {
				argument, given := answer(numbered(n))
				if !given && running {
					return nil, "internal error, command requires additional information: waiting for an answer", true
				}
				if !given {
					fields := []any{field}
					for m := range n + 1 {
						fields = append(fields, map[string]any{"id": numbered(m), "description": "type argument for the generic interface", "type": map[string]any{"kind": "lazyEnum", "source": "workspaceSymbol"}, "required": true})
					}
					asked["formFields"] = fields
					return asked, "", true
				}
				arguments = append(arguments, argument)
			}
			if len(arguments) > 0 {
				to += "[" + strings.Join(arguments, ",") + "]"
			}
			if running {
				if refused := send(replace(uri, textEdit(from+1, 0, from+1, 0, "is "+to+"\n"))); refused != "" {
					return nil, refused, true
				}
				return nil, "", true
			}
		default:
			return nil, "", false
		}
		if len(p.Answers) > 0 {
			asked["formAnswers"] = p.Answers
		}
		return asked, "", true
	}
	return nil, "", false
}

// sentArguments is a command's arguments as they were sent.
func sentArguments(body []byte) []byte {
	var m struct {
		Params struct {
			Arguments jsontext.Value `json:"arguments"`
		} `json:"params"`
	}
	_ = json.Unmarshal(body, &m)
	if m.Params.Arguments == nil {
		return []byte("[]")
	}
	return m.Params.Arguments
}
