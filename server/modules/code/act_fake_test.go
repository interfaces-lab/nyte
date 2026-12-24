package code_test

import (
	"bufio"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// With NYTE_TEST_ACTS the fake server offers to change code, each in one of
// the ways gopls hands an edit over. What it offers is read off the line a
// range starts on:
//
//	whole lines         Extract function, which it resolves to an edit: the lines become def newFunction at the end of the file, and call newFunction stands for them
//	use <name>          Extract variable, with its edit: def newVar goes before the line, which then uses it; and the same for every line that uses the name, as Extract <n> occurrences of <name>, when several do
//	call <name>         Inline call to <name>, which it resolves to an edit that leaves spaces at the end of the line; a call of stubborn it resolves to a command that fails
//	def <name>          Move declaration <name>, a command that asks for a file and sends its edit while it runs: the line goes to the end of that file, with spaces after it, and the file is made when it is not there. def disabled is listed as disabled, and nowhere in the file's name fails the command
//	class <name>        Add methods to <name>, a command that asks for an interface by a name it looks up, as <folder>.<Class>, and sends an edit that adds is <interface>
//
// Formatting a file removes the space that ends a line. An edit it sends is
// one the client may refuse, and then the command fails with the reason.
type acting struct {
	Method string         `json:"method"`
	ID     jsontext.Value `json:"id"`
	Params struct {
		TextDocument struct {
			URI string `json:"uri"`
		} `json:"textDocument"`
		Range   span `json:"range"`
		Context struct {
			Only []string `json:"only"`
		} `json:"context"`
		Kind      string `json:"kind"`
		Title     string `json:"title"`
		Data      *spot  `json:"data"`
		Command   string `json:"command"`
		Arguments []struct {
			Location spot `json:"Location"`
		} `json:"arguments"`
		Answers []formAnswer `json:"formAnswers"`
		Query   string       `json:"query"`
	} `json:"params"`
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
func (f *fake) acts(body []byte, reader *bufio.Reader, write func(map[string]any)) (result any, failure string, handled bool) {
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
	// send has the client apply an edit, and answers with why it did not.
	send := func(changes ...any) string {
		write(map[string]any{"id": "edit", "method": "workspace/applyEdit", "params": map[string]any{"edit": map[string]any{"documentChanges": changes}}})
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
	case "textDocument/codeAction":
		from := p.Range.Start.Line
		verb, name, _ := strings.Cut(strings.TrimPrefix(lines[from], "  "), " ")
		where := spot{URI: uri, Range: p.Range}
		var offered []map[string]any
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
		switch p.Command {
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
