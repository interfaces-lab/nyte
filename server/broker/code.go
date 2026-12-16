package broker

import (
	"cmp"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
)

// freshDiagnostics is how long code_diagnostics waits for a server to report
// on a file, and quietDiagnostics how long it waits for another report once
// one has come.
const (
	freshDiagnostics = 10 * time.Second
	quietDiagnostics = 2 * time.Second
)

var severities = []string{"error", "warning", "information", "hint"}

type symbolAt struct {
	Path   string     `json:"path" jsonschema:"the file, relative to the workspace root"`
	Line   lineNumber `json:"line" jsonschema:"the line the symbol is on, from 1"`
	Symbol nonBlank   `json:"symbol" jsonschema:"the symbol's name as written on that line; its first occurrence there is used"`
}

type inFile struct {
	Path string `json:"path" jsonschema:"the file, relative to the workspace root"`
}

type renameInput struct {
	symbolAt
	NewName nonBlank `json:"newName" jsonschema:"the new name"`
}

type lspPosition struct {
	Line      int `json:"line"`
	Character int `json:"character"`
}

type lspRange struct {
	Start lspPosition `json:"start"`
	End   lspPosition `json:"end"`
}

type lspLocation struct {
	URI                  string    `json:"uri"`
	Range                *lspRange `json:"range"`
	TargetURI            string    `json:"targetUri"`
	TargetRange          *lspRange `json:"targetRange"`
	TargetSelectionRange *lspRange `json:"targetSelectionRange"`
}

type lspDiagnostic struct {
	Range    lspRange `json:"range"`
	Severity int      `json:"severity"`
	Message  string   `json:"message"`
}

type textEdit struct {
	Range   lspRange `json:"range"`
	NewText string   `json:"newText"`
}

type documentChange struct {
	Kind         string `json:"kind"`
	TextDocument struct {
		URI string `json:"uri"`
	} `json:"textDocument"`
	Edits []textEdit `json:"edits"`
}

type workspaceEdit struct {
	Changes         map[string][]textEdit `json:"changes"`
	DocumentChanges []documentChange      `json:"documentChanges"`
}

// codeFile is a file a code tool works on: its folder, the chat's, and its
// path inside it.
type codeFile struct {
	folder, path string
}

func (f codeFile) abs() string { return filepath.Join(f.folder, f.path) }

func (f codeFile) uri() string { return (&url.URL{Scheme: "file", Path: f.abs()}).String() }

// shown answers a path the way the code tools write it: relative to the
// folder when it is inside, else absolute.
func (f codeFile) shown(path string) string {
	roots := []string{f.folder}
	if resolved, err := filepath.EvalSymlinks(f.folder); err == nil {
		roots = append(roots, resolved)
	}
	for _, root := range roots {
		if inside, err := filepath.Rel(root, path); err == nil && filepath.IsLocal(inside) {
			return filepath.ToSlash(inside)
		}
	}
	return path
}

func (b *Broker) codeFile(call *chats.ToolCall, path string) (codeFile, string) {
	if call.Folder == "" {
		return codeFile{}, "This chat has no folder, so no language server serves it."
	}
	file := codeFile{folder: call.Folder, path: filepath.Clean(path)}
	if filepath.IsAbs(path) {
		inside, err := filepath.Rel(call.Folder, path)
		if err != nil {
			inside = path
		}
		file.path = inside
	}
	if !filepath.IsLocal(file.path) {
		return codeFile{}, fmt.Sprintf("%s is outside the workspace root %s.", path, call.Folder)
	}
	return file, ""
}

func readText(path, shown string) (string, error) {
	held, err := os.ReadFile(path) //nolint:gosec // G304: the agent names the file to read.
	if err != nil {
		return "", err
	}
	if !utf8.Valid(held) {
		return "", fmt.Errorf("%s is not a text file", shown)
	}
	return string(held), nil
}

func unavailable(err error) string {
	if apiErr, ok := errors.AsType[*api.Error](err); ok && apiErr.Code == api.CodeNotFound {
		return "No language intelligence is available here: " + apiErr.Message
	}
	return "The language server couldn't answer: " + err.Error()
}

// locateSymbol finds the symbol on its line: its first occurrence there as a
// whole word, else its first occurrence at all.
func (b *Broker) locateSymbol(call *chats.ToolCall, input symbolAt) (codeFile, lspPosition, string) {
	file, problem := b.codeFile(call, input.Path)
	if problem != "" {
		return file, lspPosition{}, problem
	}
	text, err := readText(file.abs(), file.path)
	if err != nil {
		return file, lspPosition{}, err.Error() + "."
	}
	lines := strings.Split(text, "\n")
	if int(input.Line) > len(lines) {
		return file, lspPosition{}, fmt.Sprintf("%s has no line %d.", file.path, input.Line)
	}
	line, symbol := lines[input.Line-1], string(input.Symbol)
	word := func(c byte) bool {
		return c == '_' || c == '$' || '0' <= c && c <= '9' || 'a' <= c && c <= 'z' || 'A' <= c && c <= 'Z'
	}
	found := -1
	for from := 0; found < 0; {
		at := strings.Index(line[from:], symbol)
		if at < 0 {
			found = strings.Index(line, symbol)
			break
		}
		at += from
		if end := at + len(symbol); (at == 0 || !word(line[at-1])) && (end == len(line) || !word(line[end])) {
			found = at
		}
		from = at + 1
	}
	if found < 0 {
		return file, lspPosition{}, fmt.Sprintf("Line %d of %s does not contain %s.", input.Line, file.path, symbol)
	}
	return file, lspPosition{Line: int(input.Line) - 1, Character: len(utf16.Encode([]rune(line[:found])))}, ""
}

func (b *Broker) findLocations(ctx context.Context, file codeFile, method string, params map[string]any) ([]string, string) {
	answer, err := b.language.Request(ctx, file.folder, file.path, method, params)
	if err != nil {
		return nil, unavailable(err)
	}
	var found []lspLocation
	trimmed := strings.TrimSpace(string(answer))
	switch {
	case trimmed == "null" || trimmed == "":
	case strings.HasPrefix(trimmed, "["):
		err = json.Unmarshal(answer, &found)
	default:
		var one lspLocation
		err = json.Unmarshal(answer, &one)
		found = []lspLocation{one}
	}
	if err != nil {
		return nil, "The language server's answer couldn't be read: " + err.Error()
	}
	var lines []string
	for _, location := range found {
		address, span := location.URI, location.Range
		if address == "" {
			address, span = location.TargetURI, cmp.Or(location.TargetSelectionRange, location.TargetRange)
		}
		path, ok := filePath(address)
		if !ok || span == nil {
			continue
		}
		line := fmt.Sprintf("%s:%d:%d", file.shown(path), span.Start.Line+1, span.Start.Character+1)
		if !slices.Contains(lines, line) {
			lines = append(lines, line)
		}
	}
	return lines, ""
}

func filePath(address string) (string, bool) {
	parsed, err := url.Parse(address)
	if err != nil || parsed.Scheme != "file" {
		return "", false
	}
	return parsed.Path, true
}

func (b *Broker) codeDefinition(ctx context.Context, call *chats.ToolCall, input symbolAt) (string, chats.Outcome) {
	file, at, problem := b.locateSymbol(call, input)
	if problem != "" {
		return problem, chats.OutcomeError
	}
	found, problem := b.findLocations(ctx, file, "textDocument/definition", map[string]any{"textDocument": map[string]string{"uri": file.uri()}, "position": at})
	switch {
	case problem != "":
		return problem, chats.OutcomeError
	case len(found) == 0:
		return fmt.Sprintf("No definition found for %s.", input.Symbol), chats.OutcomeOK
	}
	return strings.Join(found, "\n"), chats.OutcomeOK
}

func (b *Broker) codeReferences(ctx context.Context, call *chats.ToolCall, input symbolAt) (string, chats.Outcome) {
	file, at, problem := b.locateSymbol(call, input)
	if problem != "" {
		return problem, chats.OutcomeError
	}
	found, problem := b.findLocations(ctx, file, "textDocument/references", map[string]any{"textDocument": map[string]string{"uri": file.uri()}, "position": at, "context": map[string]bool{"includeDeclaration": true}})
	switch {
	case problem != "":
		return problem, chats.OutcomeError
	case len(found) == 0:
		return fmt.Sprintf("No references found for %s.", input.Symbol), chats.OutcomeOK
	}
	return fmt.Sprintf("%d references:\n%s", len(found), strings.Join(found, "\n")), chats.OutcomeOK
}

func (b *Broker) codeDiagnostics(ctx context.Context, call *chats.ToolCall, input inFile) (string, chats.Outcome) {
	file, problem := b.codeFile(call, input.Path)
	if problem != "" {
		return problem, chats.OutcomeError
	}
	reported, heard, err := b.diagnosticsFor(ctx, file)
	switch {
	case err != nil:
		return unavailable(err), chats.OutcomeError
	case !heard:
		return fmt.Sprintf("No language server reported on %s.", input.Path), chats.OutcomeOK
	case len(reported) == 0:
		return input.Path + " has no diagnostics.", chats.OutcomeOK
	}
	lines := make([]string, 0, len(reported))
	for _, raw := range reported {
		var diagnostic lspDiagnostic
		if json.Unmarshal(raw, &diagnostic) != nil {
			continue
		}
		severity := "error"
		if diagnostic.Severity >= 1 && diagnostic.Severity <= len(severities) {
			severity = severities[diagnostic.Severity-1]
		}
		lines = append(lines, fmt.Sprintf("%s:%d:%d %s: %s", input.Path, diagnostic.Range.Start.Line+1, diagnostic.Range.Start.Character+1, severity, diagnostic.Message))
	}
	return strings.Join(lines, "\n"), chats.OutcomeOK
}

// diagnosticsFor waits for the file's diagnostics to settle. It asks for the
// file's symbols first, which waits for its server to start and read the
// file, then keeps the latest list once none has come for quietDiagnostics,
// or when freshDiagnostics has passed. heard is false when no list came.
func (b *Broker) diagnosticsFor(ctx context.Context, file codeFile) (reported []api.JSONObject, heard bool, err error) {
	ctx, cancel := context.WithTimeout(ctx, freshDiagnostics)
	defer cancel()

	lists := make(chan []api.JSONObject)
	followed := make(chan error, 1)
	go func() {
		followed <- b.language.Diagnostics(ctx, file.folder, file.path, func(list []api.JSONObject) error {
			select {
			case lists <- list:
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		})
	}()

	nudged := make(chan struct{})
	go func() {
		defer close(nudged)
		_, _ = b.language.Request(ctx, file.folder, file.path, "textDocument/documentSymbol", map[string]any{"textDocument": map[string]string{"uri": file.uri()}})
	}()

	var quiet <-chan time.Time
	for {
		select {
		case list := <-lists:
			reported, heard = list, true
			if nudged == nil {
				quiet = time.After(quietDiagnostics)
			}
		case <-nudged:
			nudged = nil
			quiet = time.After(quietDiagnostics)
		case <-quiet:
			if heard {
				return reported, heard, nil
			}
		case failed := <-followed:
			if ctx.Err() != nil {
				return reported, heard, nil
			}
			return reported, heard, failed
		case <-ctx.Done():
			return reported, heard, nil
		}
	}
}

func (b *Broker) codeRename(ctx context.Context, call *chats.ToolCall, input renameInput) (string, chats.Outcome) {
	file, at, problem := b.locateSymbol(call, input.symbolAt)
	if problem != "" {
		return problem, chats.OutcomeError
	}
	answer, err := b.language.Request(ctx, file.folder, file.path, "textDocument/rename", map[string]any{"textDocument": map[string]string{"uri": file.uri()}, "position": at, "newName": input.NewName})
	if err != nil {
		if apiErr, ok := errors.AsType[*api.Error](err); ok && apiErr.Code == api.CodeNotFound {
			return unavailable(err), chats.OutcomeError
		}
		return "The rename was refused: " + err.Error(), chats.OutcomeError
	}
	if strings.TrimSpace(string(answer)) == "null" {
		return "The rename was refused: There is nothing to rename here.", chats.OutcomeError
	}
	var edit workspaceEdit
	if err = json.Unmarshal(answer, &edit); err != nil {
		return "The language server's answer couldn't be read: " + err.Error(), chats.OutcomeError
	}
	planned, err := planRename(edit, string(input.Symbol))
	if err != nil {
		return "The rename was refused: " + err.Error(), chats.OutcomeError
	}

	count, written := 0, make([]string, 0, len(planned))
	for _, change := range planned {
		count += change.edits
	}
	for _, change := range planned {
		_, _, err := b.files.Edit(change.path, func(held []byte) ([]byte, error) {
			if string(held) != change.before {
				return nil, errors.New("changed")
			}
			return []byte(change.after), nil
		})
		if err != nil {
			done := ""
			if len(written) > 0 {
				done = "; these were already renamed: " + strings.Join(written, ", ")
			}
			return fmt.Sprintf("%s changed while renaming, so it was left as it was%s.", file.shown(change.path), done), chats.OutcomeError
		}
		call.Wrote(chats.Write{Path: change.path, OldText: new(change.before), NewText: new(change.after)})
		written = append(written, file.shown(change.path))
	}
	return fmt.Sprintf("Renamed %s to %s: %d edits in %s.", input.Symbol, input.NewName, count, strings.Join(written, ", ")), chats.OutcomeOK
}

type plannedFile struct {
	path          string
	before, after string
	edits         int
}

// planRename reads every file the edit changes and works out its new text,
// refusing when a range no longer holds the old name: the file changed since
// the server read it.
func planRename(edit workspaceEdit, old string) ([]plannedFile, error) {
	type fileEdits struct {
		uri   string
		edits []textEdit
	}
	var files []fileEdits
	for _, change := range edit.DocumentChanges {
		if change.Kind != "" {
			return nil, fmt.Errorf("this change would %s a file, which a returned edit cannot do yet", change.Kind)
		}
		files = append(files, fileEdits{uri: change.TextDocument.URI, edits: change.Edits})
	}
	if len(files) == 0 {
		for _, uri := range slices.Sorted(maps.Keys(edit.Changes)) {
			files = append(files, fileEdits{uri: uri, edits: edit.Changes[uri]})
		}
	}

	planned := make([]plannedFile, 0, len(files))
	for _, file := range files {
		path, ok := filePath(file.uri)
		if !ok {
			continue
		}
		before, err := readText(path, path)
		if err != nil {
			return nil, err
		}
		starts := []int{0}
		for i := range len(before) {
			if before[i] == '\n' {
				starts = append(starts, i+1)
			}
		}
		type span struct {
			start, end int
			text       string
		}
		spans := make([]span, 0, len(file.edits))
		for _, change := range file.edits {
			start, startOK := byteOffset(before, starts, change.Range.Start)
			end, endOK := byteOffset(before, starts, change.Range.End)
			if !startOK || !endOK || end < start || !strings.Contains(before[start:end], old) {
				return nil, fmt.Errorf("%s changed since the language server read it; nothing was renamed", path)
			}
			spans = append(spans, span{start: start, end: end, text: change.NewText})
		}
		slices.SortFunc(spans, func(a, b span) int { return b.start - a.start })
		after := before
		for _, s := range spans {
			after = after[:s.start] + s.text + after[s.end:]
		}
		planned = append(planned, plannedFile{path: path, before: before, after: after, edits: len(spans)})
	}
	return planned, nil
}

// byteOffset turns an LSP position, a line and a UTF-16 column, into a byte
// offset in text.
func byteOffset(text string, starts []int, at lspPosition) (int, bool) {
	if at.Line < 0 || at.Line >= len(starts) || at.Character < 0 {
		return 0, false
	}
	i, units := starts[at.Line], 0
	for units < at.Character {
		if i >= len(text) || text[i] == '\n' {
			return i, false
		}
		r, size := utf8.DecodeRuneInString(text[i:])
		units += utf16.RuneLen(r)
		i += size
	}
	return i, units == at.Character
}
