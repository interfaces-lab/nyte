package cli

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"math"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/spf13/cobra"

	"github.com/interfaces-lab/nyte/server/api"
)

const (
	exitPartial     = 4
	exitUnavailable = 5

	// codeWithin is how long a code command waits for its answer. A language
	// server that starts cold loads its workspace before it answers, which on
	// a large one outlasts the deadline of the other commands.
	codeWithin = 5 * time.Minute
	rowLimit   = 100

	codeHelp = `The Nyte server runs a language server for each language and asks it. Answers
cover a folder: --folder, else the nearest folder at or above the working
directory that holds .git, else the working directory. Paths you give and
paths printed are relative to the working directory.

Every answer is one row to a line, then one last line that says how much of
the question was checked:
  complete: ...     all of it
  partial: ...      all but what the line names, with why
  unavailable: ...  none of it, with why, such as what to install

At most 100 rows are printed. The last line says when rows were left out, and
--all prints every row. --json prints the server's result as it is, with
paths relative to the folder.

Exit codes: 0 complete, 4 partial, 5 unavailable, 2 a command that can't run
as given (mistyped, a name several symbols share, no server running), 1 any
other failure, such as a symbol nothing declares.`

	symbolHelp = `<SYMBOL> is a name path, [<PATH>:]<NAME>[.<NAME>...], such as Language.Request
or server/cli/cli.go:env.report: a symbol's name after the names of what it is
inside. Or it is a place its name is written, <PATH>:<LINE>:<COLUMN>, counted
from 1. An argument that ends in two numbers is a place. A name path several
symbols share is refused with the list of them: add the path, or give a place.`
)

// codeScope is where a code command looks: the folder its answers cover, and
// the working directory the paths it takes and prints are relative to.
type codeScope struct{ folder, cwd string }

// codeAnswer ends every result of the engine.
type codeAnswer struct {
	State     string `json:"state"`
	Unchecked []struct {
		What string `json:"what"`
		Why  string `json:"why"`
	} `json:"unchecked"`
	Reason string `json:"reason"`
}

// codeRow is a row of any result: a place, a symbol or a provider.
type codeRow struct {
	Path        string   `json:"path"`
	Line        int      `json:"line"`
	Column      int      `json:"column"`
	Text        string   `json:"text"`
	Declaration bool     `json:"declaration"`
	Name        string   `json:"name"`
	Kind        string   `json:"kind"`
	Container   string   `json:"container"`
	State       string   `json:"state"`
	Root        string   `json:"root"`
	Message     string   `json:"message"`
	Files       int      `json:"files"`
	Offers      []string `json:"offers"`
	Lacks       []string `json:"lacks"`
}

// codeQuestion is one call of the engine and how its answer reads.
type codeQuestion struct {
	method string
	params map[string]any
	// rows is the result's key that holds the rows, and noun what one is.
	rows, noun string
	// in is what the last line says the rows were looked for in.
	in   string
	line func(codeRow) string
	// nested rows are an outline's. Too many to print are cut to the outer
	// levels, where the others are cut to the first.
	nested bool
	// asked is the symbol the question is about, as it was given.
	asked string
}

var (
	placeArgument = regexp.MustCompile(`^(.+):(\d+):(\d+)$`)
	listedPlace   = regexp.MustCompile(`^(.+)(:\d+:\d+ .+)$`)
)

func codeCommand(e *env) *cobra.Command {
	code := group("code", "Ask language servers where code is defined and used",
		e.codeAction("status [<PATH>]", "List the language servers for a file or a folder",
			"Each row is a language server: its state, the files it serves, the root it\nruns for and the operations it offers. A missing one says what to install.\nThe command starts the ones that aren't running and waits for them.",
			"  See what serves this folder:\n    nyte code status\n\n  See what serves one file:\n    nyte code status server/cli/cli.go",
			func(cmd *cobra.Command, args []string) error {
				if len(args) > 1 {
					return usageFor(cmd, cmd.CommandPath()+" takes at most one path")
				}
				return nil
			},
			func(s codeScope, args []string) (codeQuestion, error) {
				q := codeQuestion{method: "code.status", params: map[string]any{}, rows: "providers", noun: "language server", in: "under " + s.shown(""), line: s.provider}
				if len(args) == 0 {
					return q, nil
				}
				path, err := s.inside(args[0])
				if err != nil {
					return q, err
				}
				if path != "." {
					q.params["path"], q.in = path, "for "+s.shown(path)
				}
				return q, nil
			}),
		e.symbolAction("def", "Print where a symbol is defined",
			"Each row is <PATH>:<LINE>:<COLUMN> and that line's text.",
			"code.definition", "definitions", "definition",
			"  Find a method by its name path:\n    nyte code def Language.Request\n\n  Find what the name at a place is:\n    nyte code def server/cli/cli.go:75:9"),
		e.symbolAction("refs", "List every place a symbol is used, and its declaration",
			"Each row is <PATH>:<LINE>:<COLUMN> and that line's text, with declaration:\nbefore it where the symbol is declared. complete means every file under the\nfolder that has the symbol's name in its text was checked. A use written\nunder another name, as after an import that renames it, can be missing.",
			"code.references", "references", "reference",
			"  List the uses of a method:\n    nyte code refs Language.Request\n\n  List the uses of one of several symbols with a name:\n    nyte code refs server/cli/cli.go:failure"),
		e.codeAction("outline <FILE>", "List the symbols a file declares",
			"Each row is <LINE>:<COLUMN>, the symbol's kind and its name path. Of more than\n100 symbols, the outer levels that fit are printed.",
			"  See what a file declares:\n    nyte code outline server/cli/cli.go",
			one("a file"),
			func(s codeScope, args []string) (codeQuestion, error) {
				path, err := s.inside(args[0])
				return codeQuestion{
					method: "code.symbols", params: map[string]any{"path": path}, rows: "symbols", noun: "symbol", in: "in " + s.shown(path), nested: true,
					line: func(r codeRow) string { return fmt.Sprintf("%d:%d %s %s", r.Line, r.Column, r.Kind, namePath(r)) },
				}, err
			}),
		e.codeAction("symbols <QUERY>", "Find symbols by part of their name path",
			"Each row is <PATH>:<LINE>:<COLUMN>, the symbol's kind and its name path.\n<QUERY> matches in any case and reaches into the symbol's own name: request\nand Language.Req both find Language.Request.",
			"  Find a symbol by part of its name:\n    nyte code symbols extensionHost",
			one("a query"),
			func(s codeScope, args []string) (codeQuestion, error) {
				return codeQuestion{
					method: "code.symbols", params: map[string]any{"query": args[0]}, rows: "symbols", noun: "symbol", in: "under " + s.shown(""),
					line: func(r codeRow) string {
						return fmt.Sprintf("%s:%d:%d %s %s", s.shown(r.Path), r.Line, r.Column, r.Kind, namePath(r))
					},
				}, nil
			}),
	)
	code.Long = codeHelp
	return code
}

// symbolAction is a command that asks one method about one symbol and prints
// the places it answers with.
func (e *env) symbolAction(name, short, long, method, rows, noun, example string) *cobra.Command {
	return e.codeAction(name+" <SYMBOL>", short, long+"\n\n"+symbolHelp, example, one("a symbol"),
		func(s codeScope, args []string) (codeQuestion, error) {
			params, err := s.address(args[0])
			return codeQuestion{method: method, params: params, rows: rows, noun: noun, in: "under " + s.shown(""), line: s.place, asked: args[0]}, err
		})
}

func (e *env) codeAction(use, short, long, example string, takes cobra.PositionalArgs, ask func(codeScope, []string) (codeQuestion, error)) *cobra.Command {
	var (
		folder string
		all    bool
	)
	cmd := &cobra.Command{
		Use:     use,
		Short:   short,
		Long:    long,
		Example: example,
		Args:    takes,
		RunE: func(cmd *cobra.Command, args []string) error {
			s, err := newCodeScope(folder)
			if err != nil {
				return err
			}
			q, err := ask(s, args)
			if err != nil {
				return err
			}
			limit := rowLimit
			if all {
				limit = math.MaxInt
			}
			return e.answerCode(cmd, s, q, limit)
		},
	}
	cmd.Flags().StringVar(&folder, "folder", "", "the folder answers cover (default the nearest with .git)")
	cmd.Flags().BoolVar(&all, "all", false, "print every row, however many")
	cmd.Flags().BoolVar(&e.json, "json", false, "print the server's result as JSON")
	return cmd
}

func one(what string) cobra.PositionalArgs {
	return func(cmd *cobra.Command, args []string) error {
		if len(args) == 1 && args[0] != "" {
			return nil
		}
		return usageFor(cmd, cmd.CommandPath()+" takes "+what)
	}
}

func newCodeScope(folder string) (codeScope, error) {
	cwd, err := os.Getwd()
	if err != nil {
		return codeScope{}, err
	}
	if folder != "" {
		folder, err = filepath.Abs(folder)
		if err != nil {
			return codeScope{}, err
		}
		if info, err := os.Stat(folder); err != nil || !info.IsDir() {
			return codeScope{}, usage("--folder is "+printable(folder)+", which isn't a folder", "nyte", "code", "--help")
		}
		return codeScope{folder: folder, cwd: cwd}, nil
	}
	for dir := cwd; ; dir = filepath.Dir(dir) {
		if _, err := os.Lstat(filepath.Join(dir, ".git")); err == nil {
			return codeScope{folder: dir, cwd: cwd}, nil
		}
		if dir == filepath.Dir(dir) {
			return codeScope{folder: cwd, cwd: cwd}, nil
		}
	}
}

// inside reads a path as the command line gives it, relative to the working
// directory, and writes it as the server takes it, relative to the folder.
func (s codeScope) inside(path string) (string, error) {
	file := path
	if !filepath.IsAbs(file) {
		file = filepath.Join(s.cwd, file)
	}
	rel, err := filepath.Rel(s.folder, file)
	if err != nil || !filepath.IsLocal(rel) {
		return "", usage(printable(path)+" is outside the folder "+printable(s.folder)+"; name the folder with --folder", "nyte", "code", "--help")
	}
	return filepath.ToSlash(rel), nil
}

// shown writes a path the server gave, relative to the folder, as a command
// prints it: relative to the working directory. A file outside the folder
// stays absolute.
func (s codeScope) shown(path string) string {
	file := filepath.FromSlash(path)
	if filepath.IsAbs(file) {
		return file
	}
	rel, err := filepath.Rel(s.cwd, filepath.Join(s.folder, file))
	if err != nil {
		return filepath.Join(s.folder, file)
	}
	return filepath.ToSlash(rel)
}

// address reads a symbol argument: a place when it ends in a line and a
// column, a name path otherwise.
func (s codeScope) address(arg string) (map[string]any, error) {
	if at := placeArgument.FindStringSubmatch(arg); at != nil {
		path, err := s.inside(at[1])
		if err != nil {
			return nil, err
		}
		line, lineErr := strconv.Atoi(at[2])
		column, columnErr := strconv.Atoi(at[3])
		if lineErr != nil || columnErr != nil || line < 1 || column < 1 {
			return nil, usage(printable(arg)+" has a line or a column that isn't a number from 1", "nyte", "code", "--help")
		}
		return map[string]any{"path": path, "line": line, "column": column}, nil
	}
	path, name, found := strings.CutLast(arg, ":")
	if !found {
		return map[string]any{"symbol": arg}, nil
	}
	if name != "" && strings.Trim(name, "0123456789") == "" {
		return nil, usage(printable(arg)+" has a line and no column; a place is <PATH>:<LINE>:<COLUMN>", "nyte", "code", "--help")
	}
	path, err := s.inside(path)
	if err != nil {
		return nil, err
	}
	return map[string]any{"symbol": path + ":" + name}, nil
}

func (s codeScope) place(r codeRow) string {
	text := printable(strings.ReplaceAll(r.Text, "\t", " "))
	if r.Declaration {
		text = "declaration: " + text
	}
	return fmt.Sprintf("%s:%d:%d %s", s.shown(r.Path), r.Line, r.Column, text)
}

func (s codeScope) provider(r codeRow) string {
	line := r.Name + ": " + r.State
	if r.Files > 0 {
		line += " for " + counted(r.Files, "file")
	}
	if r.Root != "" {
		root := r.Root
		if rel, err := filepath.Rel(s.cwd, root); err == nil {
			root = filepath.ToSlash(rel)
		}
		line += ", root " + root
	}
	if len(r.Offers) > 0 {
		line += ", offers " + strings.Join(r.Offers, " ")
	}
	if len(r.Lacks) > 0 {
		line += ", lacks " + strings.Join(r.Lacks, " ")
	}
	if r.Message != "" {
		line += ": " + printable(r.Message)
	}
	return line
}

func namePath(r codeRow) string {
	if r.Container == "" {
		return printable(r.Name)
	}
	return printable(r.Container + "." + r.Name)
}

func counted(n int, thing string) string {
	switch n {
	case 0:
		return "no " + thing + "s"
	case 1:
		return "1 " + thing
	}
	return strconv.Itoa(n) + " " + thing + "s"
}

func (e *env) answerCode(cmd *cobra.Command, s codeScope, q codeQuestion, limit int) error {
	p, err := e.paths()
	if err != nil {
		return err
	}
	params := maps.Clone(q.params)
	params["folder"] = s.folder

	ctx, release := signal.NotifyContext(context.Background(), os.Interrupt)
	defer release()
	result, err := call(ctx, p, q.method, params, codeWithin, nil)
	if ctx.Err() != nil {
		return stopped("Stopped waiting.")
	}
	if err != nil {
		return q.refused(cmd, s, err)
	}

	var parts map[string]jsontext.Value
	if err := json.Unmarshal(result, &parts); err != nil {
		return fmt.Errorf("read the result of %s: %w", q.method, err)
	}
	var (
		answer codeAnswer
		rows   []codeRow
	)
	if err := errors.Join(json.Unmarshal(parts["answer"], &answer), json.Unmarshal(parts[q.rows], &rows)); err != nil {
		return fmt.Errorf("read the result of %s: %w", q.method, err)
	}

	if e.json {
		err = e.printJSON(result)
	} else {
		_, err = fmt.Fprint(e.stdout, q.text(answer, rows, limit))
	}
	switch {
	case err != nil:
		return err
	case answer.State == "complete":
		return nil
	case answer.State == "unavailable":
		return unfinished(exitUnavailable)
	}
	return unfinished(exitPartial)
}

// text is an answer as a command prints it: its rows, up to the limit, then
// the one line that says how much was checked.
func (q codeQuestion) text(answer codeAnswer, rows []codeRow, limit int) string {
	if answer.State == "unavailable" {
		return "unavailable: " + printable(answer.Reason) + "\n"
	}

	printed, left := rows, ""
	switch {
	case len(rows) <= limit:
	case q.nested:
		// Rows up to a level are the symbols with at most that many names in
		// their path. All of them are too many, so the loop ends.
		upTo := func(level int) (kept []codeRow) {
			for _, r := range rows {
				if r.Container == "" || strings.Count(r.Container, ".")+2 <= level {
					kept = append(kept, r)
				}
			}
			return kept
		}
		level := 1
		printed = upTo(level)
		for deeper := upTo(level + 1); len(deeper) <= limit; deeper = upTo(level + 1) {
			printed, level = deeper, level+1
		}
		switch {
		case len(printed) > limit:
			printed, left = printed[:limit], fmt.Sprintf("printed the first %d at the top level", limit)
		case level == 1:
			left = fmt.Sprintf("printed the %d at the top level", len(printed))
		default:
			left = fmt.Sprintf("printed the %d in the top %d levels", len(printed), level)
		}
	default:
		printed, left = rows[:limit], fmt.Sprintf("printed the first %d", limit)
	}

	var out strings.Builder
	files := map[string]bool{}
	for _, r := range rows {
		files[r.Path] = true
	}
	for _, r := range printed {
		out.WriteString(q.line(r) + "\n")
	}
	out.WriteString(answer.State + ": " + counted(len(rows), q.noun))
	if !q.nested && len(rows) > 1 && !files[""] {
		out.WriteString(" in " + counted(len(files), "file"))
	}
	out.WriteString(" " + q.in)
	if left != "" {
		out.WriteString("; " + left + ", --all prints every row")
	}
	for i, gap := range answer.Unchecked {
		lead := "; "
		if i == 0 {
			lead = "; not checked: "
		}
		out.WriteString(lead + printable(gap.What) + " (" + printable(gap.Why) + ")")
	}
	out.WriteByte('\n')
	return out.String()
}

// refused writes what the server refused a question with as a failure of the
// command. A refusal that lists symbols, as one for a name several share
// does, keeps the list one to a line, with paths as the command prints them.
func (q codeQuestion) refused(cmd *cobra.Command, s codeScope, err error) error {
	failed, ok := errors.AsType[*failure](err)
	if !ok || failed.refused == nil || strings.HasPrefix(failed.refused.Message, "unknown method") {
		return err
	}
	command := strings.Fields(cmd.CommandPath())
	said, list, _ := strings.Cut(failed.refused.Message, "\n")
	var (
		listed  []row
		matches []string
	)
	for line := range strings.SplitSeq(list, "\n") {
		if at := listedPlace.FindStringSubmatch(line); at != nil {
			line = s.shown(at[1]) + at[2]
			matches = append(matches, line)
		}
		if line != "" {
			listed = append(listed, row{value: printable(line)})
		}
	}

	name := q.asked[strings.LastIndexByte(q.asked, ':')+1:]
	switch {
	case failed.refused.Code == api.CodeBadRequest && len(matches) > 0:
		several, _, _ := strings.Cut(said, ";")
		listed[0].label = "Matches"
		address := "<PATH>:" + name
		if name != q.asked {
			address = "<PATH>:<LINE>:<COLUMN>"
		}
		return &failure{
			reason:   failed.reason,
			headline: "Can't choose a symbol: " + printable(several),
			rows:     listed,
			next:     []step{{label: "Address one of them", argv: append(command, address)}},
			data:     map[string]any{"matches": matches},
		}
	case failed.refused.Code == api.CodeNotFound && q.asked != "":
		return &failure{
			reason:   failed.reason,
			headline: "Can't find the symbol " + printable(q.asked),
			rows:     append([]row{{"Server reported", printable(said)}}, listed...),
			next:     []step{{label: "Look for it by part of its name", argv: []string{"nyte", "code", "symbols", name[strings.LastIndexByte(name, '.')+1:]}}},
		}
	}
	return &failure{
		reason:   failed.reason,
		headline: failed.headline,
		rows:     append([]row{{"Server reported", printable(said)}}, listed...),
		next:     []step{{label: "See what it takes", argv: append(command, "--help")}},
	}
}
