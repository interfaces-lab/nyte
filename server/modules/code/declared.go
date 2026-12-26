package code

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf16"

	"github.com/interfaces-lab/nyte/server/internal/agentenv"
	"github.com/interfaces-lab/nyte/server/internal/supervisor"
	"github.com/interfaces-lab/nyte/server/internal/text"
	"github.com/interfaces-lab/nyte/server/internal/tree"
	"github.com/interfaces-lab/nyte/server/modules/language"
)

const (
	declaredIn     = ".nyte/code.json"
	checkerWithin  = 5 * time.Minute
	commandsAtOnce = 4
)

const declaredChecks = " A folder may declare checkers of its own in .nyte/code.json, which are asked beside the providers, each for the files among the paths that its globs cover; a file only such a checker covers is checked too. A checker is a row of data. One with a command is run by /bin/sh for the paths asked, a folder written as the row's folder says and a file as its file says, in the folder or in each folder above a covered file that holds the row's marker, with the environment a chat's shell command gets, up to 4 at a time, each for up to its timeout, 300 s when it names none. When the call is canceled or the time runs out, everything the command started is ended. Its findings are read from what it prints, or from the file the row names, by the reader for their format: sarif, for SARIF 2.1.0, with the level as the severity and note as information; react-doctor, for the JSON of react-doctor --json, version 3; lines, for lines such as path:line:column: message, or those the row's pattern matches, where a line that names only a file is a finding without a line; or none, where the exit code is all that is read, and a code that tells of findings makes one finding without a line, at the folder the command ran in, that says the checker exited so: what it printed is not read. Whether a command ran to its end is read from its report where the report says, as an invocation of SARIF or a project of React Doctor does, and else from its exit code: 0 for nothing found and 1 for findings unless the row says otherwise, and any other code is a failure. A command reads the disk. So a file an editor holds unsaved text of is named in unchecked with the commands that did not check it, and nothing they say of that file is listed. Nor is what it says of a file that was not asked about. A checker with a server is a language server asked textDocument/diagnostic for each file, shown as an editor has it, so unsaved text is checked; no other request reaches it. Each finding names in checkers who found it, and the findings of all are one list, sorted by path, line and column, then by checker. A finding a command gives no line for has line 0. Checkers that say the same of the same place, by code and message, make one finding that names each of them, with the worst of their severities. checkers lists a declared checker beside the providers, with how many of the files it covers it ran to its end over. A declared checker that is not installed, does not start, exits with a code that is a failure, times out, or writes what its reader can't read is named in unchecked with why, and nothing is listed for it. complete then means, too, that every declared checker that covers a file in the paths ran to its end. What the file declares is used only where the owner trusts the folder, as workspace.trust says. Elsewhere no declared checker is started, and unchecked names those that cover the paths and says the folder is not trusted. A file that can't be read, or has a field its schema does not, declares nothing, and unchecked names it with why."

var errCheckerTimedOut = errors.New("the checker timed out")

// CheckerRow is a row of data that says how one checker a folder declares is
// started and read. The engine has no code for any one of them. A command is
// run for the paths asked, and what it writes is read by the reader for its
// format. A language server is asked what it finds in each file, as the
// servers of the table are.
type CheckerRow struct {
	Name  string   `json:"name" jsonschema:"how answers name the checker; not the name of a built-in language server"`
	Files []string `json:"files" jsonschema:"the files it covers, as globs over paths relative to the folder, with slashes: * and ? within a name, ** across folders, {a,b} for either. A glob without a slash is of a file's name, in any folder"`

	// A command runs in the folder, or in each folder that holds the marker
	// and has a file asked about under it.
	Marker string `json:"marker,omitzero" jsonschema:"a file whose folder the command runs in, such as go.mod: the nearest one at or above each file it covers, and a file with none above it is not covered. It runs in the folder when absent"`
	Needs  string `json:"needs,omitzero" jsonschema:"the program the command starts, looked for on the PATH the command gets"`
	Bin    string `json:"bin,omitzero" jsonschema:"a folder of programs, such as node_modules/.bin, put on the PATH from where the command runs and from each folder above it"`

	// Command is run by /bin/sh. {paths} stands for what was asked, written
	// as the fields below say, and a word left empty is dropped. {tmp} is a
	// folder made for the run and removed after it.
	Command string `json:"command,omitzero" jsonschema:"shell text with the placeholders {paths} and {tmp}. Give this or server"`
	All     string `json:"all,omitzero" jsonschema:"what {paths} is for all of where the command runs"`
	Folder  string `json:"folder,omitzero" jsonschema:"what {paths} is for a folder asked about, with {path} relative to where the command runs; everything is checked when absent"`
	File    string `json:"file,omitzero" jsonschema:"what {paths} is for a file asked about, with {path} and {dir}, its folder; everything is checked when absent. Findings in files not asked about are left out"`

	Reader   string   `json:"reader,omitzero" jsonschema:"the format of the findings: sarif, for SARIF 2.1.0; react-doctor, for the JSON of react-doctor --json; or lines, for lines such as path:line:column: message. When absent the exit code is all that is read"`
	Report   string   `json:"report,omitzero" jsonschema:"the file the command writes its findings to; what it prints when absent, without what it prints to stderr unless the reader is lines"`
	Pattern  string   `json:"pattern,omitzero" jsonschema:"for lines, a regular expression a line with a finding matches, with the named group path, and optionally line, column, severity, code and message: a finding without a line has line 0, and one without a message says the checker flags the file"`
	Severity Severity `json:"severity,omitzero" jsonschema:"the severity of a finding its report gives none for; error when absent"`
	Columns  string   `json:"columns,omitzero" jsonschema:"what the columns of its findings count, where its report does not say or says it wrong: utf16 for UTF-16 units, as rows have them; points for code points; bytes for UTF-8 bytes, as oxlint's SARIF has them. When absent, what a SARIF report says, and else utf16"`
	Exit     *Exits   `json:"exit,omitzero" jsonschema:"what the command's exit code says; 0 for nothing found and 1 for findings when absent"`
	Timeout  int      `json:"timeout,omitzero" jsonschema:"seconds one run of the command may take; 300 when absent"`

	Server *language.Diagnoser `json:"server,omitzero" jsonschema:"a language server that is asked what it finds in each file, in place of a command, so that text an editor has not saved is checked"`
}

// Exits is what a command's exit code says of its run. Any other code is a
// run that failed.
type Exits struct {
	Clean    []int `json:"clean" jsonschema:"the codes of a run that reached its end and found nothing its exit code tells of"`
	Findings []int `json:"findings" jsonschema:"the codes of a run that reached its end and found something"`
}

// Commands is what a command a folder declares as a checker is started
// with: the ledger of the server's process trees, and the environment a
// chat's shell command gets.
type Commands struct {
	Trees *tree.Ledger
	Env   agentenv.Env
}

// Declared is what a folder declares for the engine.
type Declared struct {
	// Checkers are its own checkers.
	Checkers []CheckerRow
	// Providers names the language servers of the table it declares how to
	// start.
	Providers []string
	// Unused is why none of it is used, as a clause: the folder is not
	// trusted, or its file can't be read. It is empty when it is used.
	Unused string
	// Trusts says whether a folder below is trusted too. A checker isn't run
	// in one that isn't, nor with its programs.
	Trusts func(dir string) bool
	// Whole says whether everything below a trusted folder is trusted too. A
	// checker that takes no single file is not run where it isn't.
	Whole func(dir string) bool
}

// Valid says what is wrong with the row, as a clause.
func (r *CheckerRow) Valid() error {
	if r.Name == "" {
		return errors.New("name is empty")
	}
	if language.Row(r.Name) {
		return fmt.Errorf("name is %s, the name of a built-in language server", r.Name)
	}
	if len(r.Files) == 0 {
		return errors.New("files is empty, so it covers nothing")
	}
	if _, err := globs(r.Files); err != nil {
		return err
	}
	if r.Severity != "" && !slices.Contains(severities, r.Severity) {
		return fmt.Errorf("severity is %q; it is error, warning, information or hint", r.Severity)
	}
	switch {
	case (r.Command == "") == (r.Server == nil):
		return errors.New("it has both command and server, or neither; give one")
	case r.Server != nil:
		if r.Marker+r.Needs+r.Bin+r.All+r.Folder+r.File+r.Reader+r.Report+r.Pattern+r.Columns != "" || r.Exit != nil || r.Timeout != 0 {
			return errors.New("it has server and fields that are a command's")
		}
		return r.Server.Valid()
	case r.Reader != "" && reportReaders[r.Reader] == nil:
		return fmt.Errorf("reader is %q; it is sarif, react-doctor or lines", r.Reader)
	case r.Report != "" && r.Reader == "":
		return errors.New("it has report and no reader to read it")
	case r.Pattern != "" && r.Reader != "lines":
		return errors.New("pattern is for the reader lines")
	case r.Timeout < 0:
		return errors.New("timeout is negative")
	case !slices.Contains([]string{"", "utf16", "points", "bytes"}, r.Columns):
		return fmt.Errorf("columns is %q; it is utf16, points or bytes", r.Columns)
	}
	if r.Pattern != "" {
		pattern, err := regexp.Compile(r.Pattern)
		if err != nil {
			return fmt.Errorf("pattern is not a regular expression: %w", err)
		}
		if pattern.SubexpIndex("path") < 0 {
			return errors.New("pattern has no group named path")
		}
	}
	return nil
}

// globs compiles the globs of a row into what says whether a path, relative
// to the folder and with slashes, is covered.
func globs(patterns []string) (func(rel string) bool, error) {
	var names, paths []*regexp.Regexp
	for _, glob := range patterns {
		var written strings.Builder
		braces := 0
		for rest := strings.TrimPrefix(glob, "./"); rest != ""; {
			switch {
			case strings.HasPrefix(rest, "**/"):
				written.WriteString(`(?:.*/)?`)
				rest = rest[3:]
				continue
			case strings.HasPrefix(rest, "**"):
				written.WriteString(`.*`)
				rest = rest[2:]
				continue
			case rest[0] == '*':
				written.WriteString(`[^/]*`)
			case rest[0] == '?':
				written.WriteString(`[^/]`)
			case rest[0] == '{':
				braces++
				written.WriteString(`(?:`)
			case rest[0] == '}' && braces > 0:
				braces--
				written.WriteString(`)`)
			case rest[0] == ',' && braces > 0:
				written.WriteString(`|`)
			default:
				written.WriteString(regexp.QuoteMeta(rest[:1]))
			}
			rest = rest[1:]
		}
		compiled, err := regexp.Compile(`^` + written.String() + `$`)
		if err != nil || braces != 0 || glob == "" {
			return nil, fmt.Errorf("files has %q, which is no glob", glob)
		}
		if strings.Contains(glob, "/") {
			paths = append(paths, compiled)
		} else {
			names = append(names, compiled)
		}
	}
	return func(rel string) bool {
		name := path.Base(rel)
		return slices.ContainsFunc(names, func(glob *regexp.Regexp) bool { return glob.MatchString(name) }) ||
			slices.ContainsFunc(paths, func(glob *regexp.Regexp) bool { return glob.MatchString(rel) })
	}, nil
}

func (q *query) noteDeclarationUnused(provider string) error {
	declared, err := q.code.declares(q.ctx, q.folder)
	switch {
	case err != nil:
		return err
	case declared.Unused == "":
	case slices.Contains(declared.Providers, provider):
		if !slices.Contains(q.without, provider) {
			q.without = append(q.without, provider)
			slices.Sort(q.without)
		}
		starts := q.without[0] + " starts"
		if last := len(q.without) - 1; last > 0 {
			starts = strings.Join(q.without[:last], ", ") + " and " + q.without[last] + " start"
		}
		q.unused = fmt.Sprintf("%s declares how %s, not used: %s", declaredIn, starts, declared.Unused)
	default:
		q.noteUnreadableDeclared(declared)
	}
	return nil
}

func (q *query) noteUnreadableDeclared(declared Declared) {
	if declared.Unused != "" && len(declared.Providers) == 0 && len(declared.Checkers) == 0 {
		// A file that can't be read declares nothing that is known.
		q.unused = declaredIn + " not used: " + declared.Unused
	}
}

type checking struct {
	q        *query
	declared Declared
	rows     []*CheckerRow
	matches  []func(rel string) bool
}

func (q *query) checking(declared Declared) *checking {
	k := &checking{q: q, declared: declared}
	for i := range declared.Checkers {
		match, _ := globs(declared.Checkers[i].Files)
		k.rows, k.matches = append(k.rows, &declared.Checkers[i]), append(k.matches, match)
	}
	return k
}

func (k *checking) covers(file string) bool {
	if k == nil {
		return false
	}
	for i := range k.rows {
		if k.where(i, file) != "" {
			return true
		}
	}
	return false
}

func (k *checking) where(i int, file string) string {
	q, row := k.q, k.rows[i]
	if !k.matches[i](q.rel(file)) {
		return ""
	}
	for at := filepath.Dir(file); row.Marker != ""; at = filepath.Dir(at) {
		if _, err := os.Lstat(filepath.Join(at, row.Marker)); err == nil {
			return at
		}
		if at == q.folder || at == filepath.Dir(at) {
			return ""
		}
	}
	return q.folder
}

func (k *checking) covering(files []string) []Declares {
	rows := []Declares{}
	for i, row := range k.rows {
		covers := 0
		for _, file := range files {
			if k.where(i, file) != "" {
				covers++
			}
		}
		if covers > 0 {
			rows = append(rows, Declares{Name: row.Name, Files: covers, NotRun: k.declared.Unused})
		}
	}
	slices.SortFunc(rows, func(a, b Declares) int { return cmp.Compare(a.Name, b.Name) })
	return rows
}

// single says the checker can be given single files, and then checks no other.
func (r *CheckerRow) single() bool {
	return r.File != "" && strings.Contains(r.Command, "{paths}")
}

type part struct {
	row   *CheckerRow
	dir   string
	files []string
	// each says a folder below dir isn't trusted, so the command is given
	// each file by itself.
	each bool
}

type partResult struct {
	found   []finding
	counts  []string
	failure string
}

type checkersRan struct {
	findings []finding
	checked  map[string]int
	covered  map[string]bool
}

func (k *checking) run(files, asked []string) (checkersRan, error) {
	q := k.q
	ran := checkersRan{checked: map[string]int{}, covered: map[string]bool{}}
	if k.declared.Unused != "" {
		k.recordUnused(files)
		return ran, nil
	}
	parts, stale := k.parts(files)
	for held, names := range stale {
		reads := "reads"
		if len(names) > 1 {
			reads = "read"
		}
		q.skipFiles("", strings.Split(held, "\x00"), fmt.Sprintf("an editor holds unsaved text, and %s %s the disk", strings.Join(names, ", "), reads))
	}

	paths := q.resolveAskedPaths(asked)
	results := make([]partResult, len(parts))
	errs := make([]error, len(parts))
	slots := make(chan struct{}, commandsAtOnce)
	var wg sync.WaitGroup
	for i, p := range parts {
		wg.Go(func() {
			if p.row.Server != nil {
				results[i], errs[i] = k.serve(p)
				return
			}
			slots <- struct{}{}
			defer func() { <-slots }()
			results[i], errs[i] = k.command(p, p.pathsArg(paths))
		})
	}
	wg.Wait()
	if err := errors.Join(errs...); err != nil {
		return checkersRan{}, cmp.Or(q.ctx.Err(), err)
	}

	for i, p := range parts {
		res := results[i]
		what := p.row.Name
		if p.row.Marker != "" {
			what += " in " + q.rel(p.dir)
		}
		if res.failure != "" {
			q.gap(what, res.failure, p.files...)
			continue
		}
		ran.checked[p.row.Name] += len(p.files)
		for _, file := range p.files {
			ran.covered[file] = true
		}
		for j, counts := range res.counts {
			f := &res.found[j]
			if counts == "" || counts == "utf16" || f.at.Line < 0 {
				continue
			}
			lines := q.disk(f.file)
			if f.at.Line < len(lines) {
				f.at.Character = utf16Column(lines[f.at.Line], f.at.Character, counts)
			}
		}
		ran.findings = append(ran.findings, res.found...)
	}
	return ran, nil
}

func (k *checking) recordUnused(files []string) {
	q := k.q
	if len(k.rows) == 0 && len(k.declared.Providers) == 0 {
		// A file that can't be read declares nothing that is known, and is said once.
		q.gap(declaredIn, "not used: "+k.declared.Unused)
		q.unused = ""
		return
	}
	var names, left []string
	for i, row := range k.rows {
		hit := false
		for _, file := range files {
			if k.where(i, file) != "" {
				left, hit = append(left, file), true
			}
		}
		if hit && !slices.Contains(names, row.Name) {
			names = append(names, row.Name)
		}
	}
	if len(names) > 0 {
		slices.Sort(names)
		q.gap(strings.Join(names, ", "), fmt.Sprintf("declared in %s, not run: %s", declaredIn, k.declared.Unused), left...)
	}
}

func (k *checking) parts(files []string) (parts []*part, stale map[string][]string) {
	unsaved := k.q.code.files.Unsaved()
	stale = map[string][]string{}
	for i, row := range k.rows {
		within, denied, trusted := map[string]*part{}, map[string][]string{}, map[string]bool{k.q.folder: true}
		// What checks a file may load the config beside it.
		trusts := func(dir string) bool {
			yes, known := trusted[dir]
			if !known {
				yes = k.declared.Trusts(dir)
				trusted[dir] = yes
			}
			return yes
		}
		var unread []string
		for _, file := range files {
			dir := k.where(i, file)
			switch {
			case dir == "":
				continue
			case row.Server == nil && slices.Contains(unsaved, file):
				// A command sees the disk only.
				unread = append(unread, file)
				continue
			case !trusts(dir):
				denied[dir] = append(denied[dir], file)
				continue
			case !trusts(filepath.Dir(file)):
				denied[filepath.Dir(file)] = append(denied[filepath.Dir(file)], file)
				continue
			case within[dir] == nil:
				within[dir] = &part{row: row, dir: dir, each: !k.declared.Whole(dir)}
				if !within[dir].each || row.single() {
					parts = append(parts, within[dir])
				}
			}
			within[dir].files = append(within[dir].files, file)
		}
		for dir, p := range within {
			if p.each && !row.single() {
				k.q.gap(row.Name+" in "+k.q.rel(dir), "declared in "+declaredIn+", not run: it can't be given single files, and a folder in this one is not trusted", p.files...)
			}
		}
		for dir, left := range denied {
			k.q.gap(row.Name+" in "+k.q.rel(dir), "declared in "+declaredIn+", not run: the folder is not trusted", left...)
		}
		if len(unread) > 0 {
			held := strings.Join(unread, "\x00")
			stale[held] = append(stale[held], row.Name)
		}
	}
	return parts, stale
}

type askedPath struct {
	at   string
	file bool
}

func (q *query) resolveAskedPaths(asked []string) []askedPath {
	if len(asked) == 0 {
		asked = []string{"."}
	}
	paths := make([]askedPath, len(asked))
	for i, given := range asked {
		at := filepath.Join(q.folder, filepath.Clean(given))
		info, err := os.Stat(at)
		paths[i] = askedPath{at: at, file: err != nil || !info.IsDir()}
	}
	return paths
}

func (p *part) pathsArg(paths []askedPath) string {
	if p.each {
		paths = nil
		for _, file := range p.files {
			paths = append(paths, askedPath{at: file, file: true})
		}
	}
	var (
		written []string
		slash   = string(filepath.Separator)
	)
	for _, asked := range paths {
		rel, err := filepath.Rel(p.dir, asked.at)
		form := p.row.Folder
		switch {
		case strings.HasPrefix(p.dir+slash, asked.at+slash):
			return p.row.All
		case err != nil || !filepath.IsLocal(rel):
			continue
		case asked.file && !slices.Contains(p.files, asked.at):
			continue
		case asked.file:
			form = p.row.File
		case !slices.ContainsFunc(p.files, func(file string) bool { return strings.HasPrefix(file, asked.at+slash) }):
			continue
		}
		if form == "" {
			return p.row.All
		}
		rel = filepath.ToSlash(rel)
		if word := text.ShellQuote(strings.NewReplacer("{path}", rel, "{dir}", path.Dir(rel)).Replace(form)); !slices.Contains(written, word) {
			written = append(written, word)
		}
	}
	return strings.Join(written, " ")
}

// Answer columns count UTF-16 units, as LSP does; a checker that counts code points or bytes is converted.
func utf16Column(line string, column int, counts string) int {
	switch counts {
	case "points":
		before := []rune(line)
		return len(utf16.Encode(before[:min(column, len(before))]))
	case "bytes":
		return len(utf16.Encode([]rune(line[:min(column, len(line))])))
	}
	return column
}

func (k *checking) commandPATH(row *CheckerRow, dir string) string {
	// The row's programs come first, from the command directory upward.
	var own []string
	for at := dir; row.Bin != ""; at = filepath.Dir(at) {
		if at == k.q.folder || k.declared.Trusts(at) {
			own = append(own, filepath.Join(at, row.Bin))
		}
		if at == k.q.folder || at == filepath.Dir(at) {
			break
		}
	}
	return strings.Join(append(own, k.q.code.env.Path()), string(os.PathListSeparator))
}

func (r *CheckerRow) exits() Exits {
	if r.Exit != nil {
		return *r.Exit
	}
	return Exits{Clean: []int{0}, Findings: []int{1}}
}

func (k *checking) command(p *part, paths string) (partResult, error) {
	q, row := k.q, p.row
	env := q.code.env.Vars(nil)
	programs := k.commandPATH(row, p.dir)
	if row.Needs != "" && !slices.ContainsFunc(filepath.SplitList(programs), func(dir string) bool {
		info, err := os.Stat(filepath.Join(dir, row.Needs))
		return err == nil && !info.IsDir() && info.Mode()&0o111 != 0
	}) {
		return partResult{failure: row.Needs + " is not installed: it is not on the PATH of the Nyte server"}, nil
	}

	tmp, err := os.MkdirTemp("", "nyte-check-")
	if err != nil {
		return partResult{}, err
	}
	defer func() { _ = os.RemoveAll(tmp) }()

	// What the command prints is kept in a file, apart from what it prints
	// to stderr unless both are read as lines.
	printed := filepath.Join(tmp, "printed")
	keep := "exec >" + text.ShellQuote(printed)
	if row.Reader == "" || row.Reader == "lines" {
		keep += " 2>&1"
	}
	var command []string
	for word := range strings.SplitSeq(row.Command, " ") {
		// Only a word that its placeholder leaves empty is dropped: the
		// spaces the row writes stay, since they may be in quotes.
		filled := strings.NewReplacer("{paths}", paths, "{tmp}", text.ShellQuote(tmp)).Replace(word)
		if filled != "" || word == "" {
			command = append(command, filled)
		}
	}
	from := printed
	if row.Report != "" {
		from = strings.ReplaceAll(row.Report, "{tmp}", tmp)
		if !filepath.IsAbs(from) {
			from = filepath.Join(p.dir, from)
		}
	}
	left, _ := os.Stat(from)
	within := checkerWithin
	if row.Timeout > 0 {
		within = time.Duration(row.Timeout) * time.Second
	}
	ctx, end := context.WithCancelCause(q.ctx)
	defer end(nil)
	go func() {
		select {
		case <-q.code.after(within):
			end(errCheckerTimedOut)
		case <-ctx.Done():
		}
	}()
	exit, err := supervisor.Run(ctx, supervisor.Command{
		Path: "/bin/sh", Args: []string{"-c", keep + "\n" + strings.Join(command, " ")},
		Dir: p.dir, Env: append(slices.Clip(env), "PATH="+programs), Ledger: q.code.trees,
	})
	switch {
	case err != nil:
		return partResult{}, err
	case exit.Killed && errors.Is(context.Cause(ctx), errCheckerTimedOut):
		return partResult{failure: fmt.Sprintf("timed out after %d s", int(within.Seconds()))}, nil
	case exit.Killed:
		return partResult{}, q.ctx.Err()
	}

	exits := row.exits()
	ending := func() string {
		output := strings.TrimSpace(exit.Output)
		if row.Reader == "" || row.Reader == "lines" {
			f, err := os.Open(printed) //nolint:gosec // G304: the file the command's output was kept in.
			if err == nil {
				defer func() { _ = f.Close() }()
				const tailLimit = 64 << 10
				if info, err := f.Stat(); err == nil && info.Size() > tailLimit {
					_, _ = f.Seek(info.Size()-tailLimit, io.SeekStart)
				}
				all, _ := io.ReadAll(io.LimitReader(f, tailLimit))
				output = strings.TrimSpace(string(all))
			} else {
				output = ""
			}
		}
		lines := strings.Split(strings.ReplaceAll(output, tmp, "{tmp}"), "\n")
		return lines[len(lines)-1]
	}
	if !slices.Contains(exits.Clean, exit.Code) && !slices.Contains(exits.Findings, exit.Code) {
		failure := fmt.Sprintf("exited %d", exit.Code)
		if last := ending(); last != "" {
			failure += ": " + firstLine(last)
		}
		return partResult{failure: failure}, nil
	}

	fallback := max(slices.Index(severities, row.Severity), 0)
	if row.Reader == "" {
		// What the command printed is not in the finding: it is the tool's
		// to word, and may differ from one run to the next.
		if slices.Contains(exits.Findings, exit.Code) {
			return partResult{found: []finding{{file: p.dir, at: position{Line: -1, Character: -1}, severity: fallback, message: fmt.Sprintf("%s exited %d", row.Name, exit.Code), by: []string{row.Name}}}}, nil
		}
		return partResult{}, nil
	}

	// A report that is as it was before the command ran is an earlier run's.
	if now, err := os.Stat(from); err == nil && left != nil && os.SameFile(left, now) && now.ModTime().Equal(left.ModTime()) && now.Size() == left.Size() {
		return partResult{failure: fmt.Sprintf("wrote no report; it exited %d", exit.Code)}, nil
	}
	return q.readCheckerFindings(p, from, exit.Code, ending), nil
}

func (q *query) readCheckerFindings(p *part, from string, exitCode int, ending func() string) partResult {
	row, exits := p.row, p.row.exits()
	fallback := max(slices.Index(severities, row.Severity), 0)
	report, err := os.Open(from) //nolint:gosec // G304: the file the row says the command writes, or the one its output was kept in.
	if err != nil {
		return partResult{failure: fmt.Sprintf("wrote no report; it exited %d", exitCode)}
	}
	if info, err := report.Stat(); err == nil && info.Mode().IsRegular() && info.Size() > reportLimit {
		_ = report.Close()
		return partResult{failure: fmt.Sprintf("its report is over %d MiB", reportLimit>>20)}
	}
	limited := &io.LimitedReader{R: report, N: reportLimit}
	read, err := reportReaders[row.Reader](limited, row)
	var truncated bool
	if err == nil && limited.N == 0 {
		var extra [1]byte
		if n, _ := report.Read(extra[:]); n > 0 {
			truncated = true
		}
	}
	_ = report.Close()
	switch {
	case truncated:
		return partResult{failure: fmt.Sprintf("its report is over %d MiB", reportLimit>>20)}
	case err != nil:
		failure := fmt.Sprintf("its output can't be read as %s: %s; it exited %d", row.Reader, firstLine(strings.TrimPrefix(err.Error(), "jsontext: ")), exitCode)
		if last := ending(); row.Reader != "lines" && last != "" {
			failure += " and said: " + firstLine(last)
		}
		return partResult{failure: failure}
	case read.unfinished != "":
		return partResult{failure: firstLine(read.unfinished)}
	case slices.Contains(exits.Findings, exitCode) && len(read.findings) == 0:
		return partResult{failure: fmt.Sprintf("exited %d, and its report names no finding", exitCode)}
	}
	var res partResult
	for _, s := range read.findings {
		f := finding{file: p.dir, at: position{Line: -1, Character: -1}, severity: s.severity, code: s.code, source: s.source, message: cmp.Or(s.message, row.Name+" flags it"), by: []string{row.Name}}
		if f.severity < 0 {
			f.severity = fallback
		}
		if s.path != "" {
			f.file = s.path
			if !filepath.IsAbs(f.file) {
				f.file = filepath.Join(p.dir, f.file)
			}
			// A checker may name a file by where the folder's links lead.
			for _, root := range q.roots[1:] {
				if rel, err := filepath.Rel(root, f.file); err == nil && filepath.IsLocal(rel) {
					f.file = filepath.Join(q.folder, rel)
				}
			}
			if _, asked := slices.BinarySearch(p.files, f.file); !asked {
				continue
			}
			if s.line > 0 {
				f.at = position{Line: s.line - 1, Character: max(s.column, 1) - 1}
			}
		}
		res.found, res.counts = append(res.found, f), append(res.counts, cmp.Or(row.Columns, s.counts))
	}
	return res
}

func (k *checking) serve(p *part) (partResult, error) {
	q := k.q
	waiting, stop := context.WithCancel(q.ctx)
	defer stop()
	go func() {
		select {
		case <-q.code.after(toldWithin):
			stop()
		case <-waiting.Done():
		}
	}()
	server, err := q.code.language.Diagnose(waiting, q.folder, p.row.Name, *p.row.Server)
	if unserved, ok := errors.AsType[*language.UnservedError](err); ok {
		return partResult{failure: q.unservedAnswer(unserved).Reason}, nil
	}
	if err != nil && q.ctx.Err() == nil && waiting.Err() != nil {
		return partResult{failure: fmt.Sprintf("nothing from %s in %d s", p.row.Name, int(toldWithin.Seconds()))}, nil
	}
	if err != nil {
		return partResult{}, err
	}
	q.hold(server)
	if !server.Pulls(p.files[0]) {
		return partResult{failure: q.lacks(server, checks).Reason}, nil
	}
	if len(p.files) > checkLimit {
		return partResult{failure: fmt.Sprintf("%s are over the %d a call checks with it", count(len(p.files), "file"), checkLimit)}, nil
	}
	found := make([][]finding, len(p.files))
	by := []string{p.row.Name}
	err = each(len(p.files), func(i int) error {
		file := p.files[i]
		if err := server.Show(file); err != nil {
			return err
		}
		answer, err := server.Request(q.ctx, checks.method, map[string]any{"textDocument": textDoc(file)})
		if err != nil {
			return fmt.Errorf("%s: %w", q.rel(file), err)
		}
		var report struct {
			Items []jsontext.Value `json:"items"`
		}
		if err := json.Unmarshal(answer, &report); err != nil {
			return fmt.Errorf("it answered for %s with what isn't a report: %w", q.rel(file), err)
		}
		found[i], err = q.parseDiagnostics(server, file, report.Items, by)
		return err
	})
	switch {
	case q.ctx.Err() != nil:
		return partResult{}, q.ctx.Err()
	case err != nil:
		return partResult{failure: firstLine(err.Error())}, nil
	}
	return partResult{found: slices.Concat(found...)}, nil
}

func (q *query) disk(file string) []string {
	if lines, ok := q.texts[file]; ok {
		return lines
	}
	var lines []string
	if text, err := q.code.files.ReadText(filepath.Dir(file), filepath.Base(file)); err == nil {
		lines = strings.Split(text, "\n")
	}
	q.texts[file] = lines
	return lines
}

func (q *query) findingLocation(f finding) Location {
	switch {
	case f.server != nil:
		return q.location(f.server, f.place)
	case f.at.Line < 0:
		return Location{Path: q.rel(f.file)}
	}
	return q.locationIn(q.disk(f.file), f.place)
}

func merged(all []finding) []finding {
	for i := range all {
		if all[i].by == nil {
			all[i].by = []string{all[i].server.Name()}
		}
	}
	same := func(a, b finding) int {
		return cmp.Or(comparePlaces(a.place, b.place), cmp.Compare(a.code, b.code), cmp.Compare(a.message, b.message))
	}
	slices.SortFunc(all, func(a, b finding) int {
		return cmp.Or(same(a, b), slices.Compare(a.by, b.by), cmp.Compare(a.severity, b.severity), cmp.Compare(a.source, b.source))
	})
	var once []finding
	for _, f := range all {
		if n := len(once); n > 0 && same(once[n-1], f) == 0 {
			last := &once[n-1]
			last.by = slices.Compact(slices.Sorted(slices.Values(slices.Concat(last.by, f.by))))
			last.severity, last.source = min(last.severity, f.severity), cmp.Or(last.source, f.source)
			continue
		}
		once = append(once, f)
	}
	slices.SortFunc(once, func(a, b finding) int {
		return cmp.Or(comparePlaces(a.place, b.place), slices.Compare(a.by, b.by), cmp.Compare(a.severity, b.severity), cmp.Compare(a.code, b.code), cmp.Compare(a.source, b.source), cmp.Compare(a.message, b.message))
	})
	return once
}
