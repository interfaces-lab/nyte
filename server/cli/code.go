package cli

import (
	"cmp"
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
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/spf13/cobra"
	"github.com/spf13/pflag"

	"github.com/interfaces-lab/nyte/server/api"
)

const (
	// exitFound is how nyte code check ends when it found an error, however
	// much it checked.
	exitFound       = 3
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
paths in rows are relative to the working directory. The last line names what
was not checked by paths relative to the folder.

<SYMBOL> is a name path, [<PATH>:]<NAME>[.<NAME>...], such as Language.Request
or server/cli/cli.go:env.report, or a place the name is written,
<PATH>:<LINE>:<COLUMN>, as rows print one. <RANGE> is <PATH>:<LINE>-<LINE>,
those whole lines, or <PATH>:<LINE>:<COLUMN>-<LINE>:<COLUMN>.

Every answer is one row to a line, then one last line that says how much of
the question was checked:
  complete: ...     all of it, so no rows means there are none
  partial: ...      all but what the line names, with why
  unavailable: ...  none of it, with why, such as what to install

The commands that change files, as rename, extract, fix, format and tidy do,
make the edit and print <PATH>: <N> edits for each file, and with --plan
print it as a diff and change nothing. Where the language server lacks the
operation, as the TypeScript ones lack most refactorings, the answer is
unavailable and nothing changes: the edit is then made by hand.

A folder's .nyte/code.json may declare checkers of its own and how its
language servers start. It is used once the folder's owner trusts it, which
nobody else can. Until then the last line of an answer says what was left
out, and check is partial for the checkers not run.

At most 100 rows are printed. The last line says when rows were left out, and
--all prints every row. A last line that says a file and 3 more were not
checked names them all with --all, one to a line above it:
  not checked: <PATH> (<WHY>)
--json prints the server's result as it is, with
paths relative to the folder.

Exit codes: 0 complete, 3 check found errors, 4 partial, 5 unavailable, 2 a
command that can't run as given (mistyped, a name several symbols share, no
server running), 1 any other failure, such as a symbol nothing declares.`

	addressHelp = `<SYMBOL> is a name path, [<PATH>:]<NAME>[.<NAME>...], such as Language.Request
or server/cli/cli.go:env.report: a symbol's name after the names of what it is
inside. Or it is a place its name is written, <PATH>:<LINE>:<COLUMN>, counted
from 1, a tab as one column. An argument that ends in two numbers is a place.`

	symbolHelp = addressHelp + `
A name path several symbols share is refused with the list of them: add the
path, or give a place.`

	// usesHelp is for the commands that answer for each symbol a name can mean.
	usesHelp = addressHelp + `
A name path several symbols share, up to 12, is answered for each of them,
under a line with the name and its place. An interface's method and those
that implement it have uses in common, and are one answer: a use in it is of
one of them or more.`

	answerHelp = `The last line says how much was checked: complete, partial with what was not
and why, or unavailable with why. Exit codes: 0 complete, 4 partial,
5 unavailable. At most 100 rows are printed unless --all is given, and the
last line says when rows were left out. --all also names every file that was
not checked, one to a line above the last.`
)

// codeScope is where a code command looks: the folder its answers cover, and
// the working directory the paths it takes and prints are relative to.
type codeScope struct{ folder, cwd string }

// codeAnswer ends every result of the engine.
type codeAnswer struct {
	State     string          `json:"state"`
	Provider  string          `json:"provider"`
	Checked   string          `json:"checked"`
	Unchecked []codeUnchecked `json:"unchecked"`
	Reason    string          `json:"reason"`
	Declared  string          `json:"declared"`
	Untrusted string          `json:"untrusted"`
}

type codeUnchecked struct {
	What  string   `json:"what"`
	Why   string   `json:"why"`
	Files []string `json:"files"`
}

// left is a line for each thing the answer did not check, every file of it
// that the last line only counts among them. Only --all asks for them. No
// row of a result starts as they do.
func (a codeAnswer) left(limit int, shown func(string) string) string {
	if limit < math.MaxInt {
		return ""
	}
	var out strings.Builder
	for _, gap := range a.Unchecked {
		files := gap.Files
		if len(files) == 0 {
			files = []string{gap.What}
		}
		for _, file := range files {
			out.WriteString("not checked: " + shown(printable(file)) + " (" + printable(gap.Why) + ")\n")
		}
	}
	return out.String()
}

// codeRow is a row of any result: a place, a symbol, a call, a provider, a
// finding, a file an edit changes or an action a provider offers.
type codeRow struct {
	Path        string      `json:"path"`
	Line        int         `json:"line"`
	Column      int         `json:"column"`
	Text        string      `json:"text"`
	Declaration bool        `json:"declaration"`
	Twin        bool        `json:"twin"`
	Name        string      `json:"name"`
	Kind        string      `json:"kind"`
	Container   string      `json:"container"`
	State       string      `json:"state"`
	Root        string      `json:"root"`
	Message     string      `json:"message"`
	Files       int         `json:"files"`
	Lacks       []string    `json:"lacks"`
	Severity    string      `json:"severity"`
	Code        string      `json:"code"`
	Source      string      `json:"source"`
	Checkers    []string    `json:"checkers"`
	Edits       int         `json:"edits"`
	Operation   string      `json:"operation"`
	From        string      `json:"from"`
	Diff        string      `json:"diff"`
	Title       string      `json:"title"`
	Disabled    string      `json:"disabled"`
	Fixes       string      `json:"fixes"`
	Inputs      []codeInput `json:"inputs"`
	// label says what a row is, where a command lists rows of several kinds.
	label string
}

// codeResult is what a method of the engine answers: its rows, how much was
// checked, and what only some methods have.
type codeResult struct {
	raw    jsontext.Value
	rows   []codeRow
	Answer codeAnswer `json:"answer"`
	Counts struct {
		Errors      int `json:"errors"`
		Warnings    int `json:"warnings"`
		Information int `json:"information"`
		Hints       int `json:"hints"`
	} `json:"counts"`
	// Checkers are the checkers that ran, for a check, and the ones the
	// folder declares, for a status, with why they would not run.
	Checkers []struct {
		Name   string `json:"name"`
		Files  int    `json:"files"`
		NotRun string `json:"not_run"`
	} `json:"checkers"`
	Applied bool   `json:"applied"`
	ID      string `json:"id"`
	// Unchanged counts the files an edit of several was asked about and
	// leaves as they are.
	Unchanged int `json:"unchanged"`
	// Outside counts the rows of a hierarchy in files that are not the
	// folder's own.
	Outside int `json:"outside"`
	// shared is how many symbols the rows are the uses of, when they are several
	// of one name that have uses in common.
	shared int
	// Actions and Inputs say why an edit is unavailable: the actions there
	// were to take when it was not one, and what the provider asked for.
	Actions []codeRow      `json:"actions"`
	Inputs  []codeInput    `json:"inputs"`
	Leaves  string         `json:"leaves"`
	Result  jsontext.Value `json:"result"`
	// shown is an answer of code.show.
	shown shownCode
}

// codeQuestion is one call of the engine and how its answer reads.
type codeQuestion struct {
	method string
	params map[string]any
	// rows is the result's key that holds the rows.
	rows string
	line func(codeRow) string
	// found is what the last line says after the state: what the rows are,
	// and where they were looked for.
	found func(codeResult) string
	// nested rows are an outline's. Too many to print are cut to the outer
	// levels, where the others are cut to the first.
	nested bool
	// asked is the symbol the question is about, as it was given.
	asked string
	// outside asks for the rows in files that are not the folder's own too.
	outside bool
	// uses says the rows are uses of the symbol, and a name that several
	// symbols share is asked about at each of them.
	uses bool
	// edit says how a question that ends in an edit was asked.
	edit *codeEdit
}

var (
	placeArgument = regexp.MustCompile(`^(.+):(\d+):(\d+)$`)
	listedPlace   = regexp.MustCompile(`^(.+)(:\d+:\d+[ ,].+)$`)
	severities    = []string{"error", "warning", "information", "hint"}
)

func codeCommand(e *env) *cobra.Command {
	code := group("code", "Ask language servers about code, check it and change it",
		e.codeAction("status [<PATH>]", "List the language servers for a file or a folder",
			"Each row is a language server: its state, the files it serves, the root it\nruns for and the operations it lacks. A missing one says what to install.\nThe command starts the ones that aren't running and waits for them. The\nlast line names the checkers the folder's .nyte/code.json declares for the\nfiles, each with how many it covers.",
			"  See what serves this folder:\n    nyte code status\n\n  See what serves one file:\n    nyte code status server/cli/cli.go",
			func(cmd *cobra.Command, args []string) error {
				if len(args) > 1 {
					return usageFor(cmd, cmd.CommandPath()+" takes at most one path")
				}
				return nil
			},
			func(s codeScope, args []string) (codeQuestion, error) {
				q := codeQuestion{method: "code.status", params: map[string]any{}, rows: "providers", line: s.provider}
				path := "."
				if len(args) > 0 {
					var err error
					if path, err = s.inside(args[0]); err != nil {
						return q, err
					}
				}
				serves := s.found("language server", "under "+s.shown(""))
				if path != "." {
					q.params["path"], serves = path, s.found("language server", "for "+s.shown(path))
				}
				q.found = func(r codeResult) string {
					if len(r.Checkers) == 0 {
						return serves(r)
					}
					declared := make([]string, len(r.Checkers))
					for i, checker := range r.Checkers {
						declared[i] = printable(checker.Name) + " for " + counted(checker.Files, "file")
					}
					said := serves(r) + "; declared checkers: " + strings.Join(declared, ", ")
					if why := r.Checkers[0].NotRun; why != "" {
						said += ", not run: " + printable(why)
					}
					return said
				}
				return q, nil
			}),
		e.symbolAction("def", "Print where a symbol is defined",
			"Each row is <PATH>:<LINE>:<COLUMN> and that line's text.",
			"  Find a method by its name path:\n    nyte code def Language.Request\n\n  Find what the name at a place is:\n    nyte code def server/cli/cli.go:75:9",
			func(s codeScope) codeQuestion {
				return codeQuestion{method: "code.definition", rows: "definitions", line: s.place, found: s.found("definition", "under "+s.shown(""))}
			}),
		e.showCommand(),
		e.symbolAction("refs", "List every place a symbol is used, and its declaration",
			"Each row is <PATH>:<LINE>:<COLUMN> and that line's text, with declaration:\nbefore it where the symbol is declared, and twin declaration: where it is\ndeclared again for another build, as in a file for another system. complete\nmeans every file under the folder that has the symbol's name in its text was\nchecked. A use written under another name, or built from a string, can be\nmissing. A TypeScript server is asked again for the uses under the name an\nimport or an export gives the symbol, and for those of a default export.",
			"  List the uses of a method:\n    nyte code refs Language.Request\n\n  List the uses of one of several symbols with a name:\n    nyte code refs server/cli/cli.go:failure",
			func(s codeScope) codeQuestion {
				return codeQuestion{method: "code.references", rows: "references", uses: true, line: s.place, found: s.found("reference", "under "+s.shown(""))}
			}),
		e.implsCommand(),
		e.callsCommand(),
		e.typesCommand(),
		e.checkCommand(),
		e.editAction("rename <SYMBOL> <NEW_NAME>", "Rename a symbol everywhere it is used",
			"The rename is made in every file, and each row is <PATH>: the number of\nedits made there. Nothing is checked afterwards. <NEW_NAME> is taken as\ngiven: a name the language doesn't allow, or one already taken, can break\nthe code. complete means every file with the symbol's name in its text was\nchecked for uses, as for nyte code refs.\n\nA partial answer changes nothing unless --partial is given, and the last\nline says so. --plan changes nothing and prints the edit as a diff, with an\nID in the last line: --expect <ID> then makes the edit only if it is still\nthat one. The diff's paths are relative to the folder, so git apply takes\nit there. Below the top of a repository git apply skips the files outside\nthe working directory and says nothing, so the last line names the command\nthat applies all of it.\n\n"+symbolHelp+"\n\nThe last line says how much was checked for uses: complete, partial with\nwhat was not and why, or unavailable with why, as when the language server\nrefuses the name. Exit codes: 0 complete, 4 partial, 5 unavailable.",
			"  Rename a method:\n    nyte code rename Language.Request Ask\n\n  See the edit first, then make exactly that one:\n    nyte code rename Language.Request Ask --plan\n    nyte code rename Language.Request Ask --expect 1d8785a544ea4dcb",
			func(cmd *cobra.Command, args []string) error {
				if len(args) == 2 && args[0] != "" && args[1] != "" {
					return nil
				}
				return usageFor(cmd, cmd.CommandPath()+" takes a symbol and its new name")
			},
			func(s codeScope, args []string) (codeQuestion, error) {
				params, err := s.address(args[0])
				if err != nil {
					return codeQuestion{}, err
				}
				params["new_name"] = args[1]
				return codeQuestion{method: "code.rename", params: params, rows: "changes", asked: args[0]}, nil
			}),
		e.extractCommand(),
		e.inlineCommand(),
		e.moveCommand(),
		e.relocateCommand(),
		e.signatureCommand(),
		e.actionsCommand(),
		e.actCommand(),
		e.fixCommand(),
		e.sweepCommand("format", "Format files as their language servers format them",
			"Each file is formatted whole, by the language server that serves it: gopls\nformats as gofmt does, and the TypeScript servers with the file's own\nindentation. No formatter configuration of the repository is read, so where\nanother tool formats the code, run that tool: this may undo it.",
			"  Format the files you changed:\n    nyte code format server/cli/code.go server/cli/cli.go\n\n  See what formatting a folder would change:\n    nyte code format server/cli --plan"),
		e.sweepCommand("imports", "Add, remove and sort the imports of files",
			"Each file's imports are put in order by its language server: gopls adds the\nimports the code needs and it can find, removes those nothing uses, and\nsorts them. The TypeScript servers remove those nothing uses and sort the\nrest, and add none: nyte code fix adds a missing one there.",
			"  Put the imports of a file in order:\n    nyte code imports server/cli/code.go\n\n  See what it would change in a folder:\n    nyte code imports server/cli --plan"),
		e.implementCommand(),
		e.generateCommand(),
		e.depsCommand(),
		e.upgradeCommand(),
		e.tidyCommand(),
		e.codeAction("outline <FILE>", "List the symbols a file declares",
			"Each row is <LINE>:<COLUMN>, the symbol's kind and its name path. Of more than\n100 symbols, the outer levels that fit are printed.\n\n"+answerHelp,
			"  See what a file declares:\n    nyte code outline server/cli/cli.go",
			one("a file"),
			func(s codeScope, args []string) (codeQuestion, error) {
				path, err := s.inside(args[0])
				return codeQuestion{
					method: "code.symbols", params: map[string]any{"path": path}, rows: "symbols", nested: true,
					line:  func(r codeRow) string { return fmt.Sprintf("%d:%d %s %s", r.Line, r.Column, r.Kind, namePath(r)) },
					found: func(r codeResult) string { return counted(len(r.rows), "symbol") + " in " + s.shown(path) },
				}, err
			}),
		e.codeAction("symbols <QUERY>", "Find symbols by part of their name path",
			"Each row is <PATH>:<LINE>:<COLUMN>, the symbol's kind and its name path.\n<QUERY> matches in any case and reaches into the symbol's own name: request\nand Language.Req both find Language.Request.\n\n"+answerHelp,
			"  Find a symbol by part of its name:\n    nyte code symbols extensionHost",
			one("a query"),
			func(s codeScope, args []string) (codeQuestion, error) {
				return codeQuestion{method: "code.symbols", params: map[string]any{"query": args[0]}, rows: "symbols", line: s.symbol, found: s.found("symbol", "under "+s.shown(""))}, nil
			}),
	)
	code.Long = codeHelp
	return code
}

const outsideHelp = `Rows are listed for the folder's own files. The ones in other files, outside
the folder as in a library, or ignored by git in it as under node_modules,
are counted in the last line, and --outside lists them too, last.`

// outside adds the option that lists the rows of a hierarchy in files that
// are not the folder's own, which a question asks for only when it is given.
func outside(cmd *cobra.Command, wanted *bool) *cobra.Command {
	cmd.Flags().BoolVar(wanted, "outside", false, "list the rows in files that are not the folder's own too")
	return cmd
}

// reach is the last line's words for rows of a hierarchy: how many there
// are, and how many are in files that are not the folder's own, which are
// among the rows when they were asked for.
func (s codeScope) reach(noun string, listed *bool) func(codeResult) string {
	return func(r codeResult) string {
		switch {
		case r.Outside == 0:
			return s.found(noun, "under "+s.shown(""))(r)
		case *listed:
			return fmt.Sprintf("%s, %d of them outside %s", strings.TrimSuffix(s.found(noun, "")(r), " "), r.Outside, s.shown(""))
		}
		return s.found(noun, fmt.Sprintf("under %s; %d more outside it, which --outside lists", s.shown(""), r.Outside))(r)
	}
}

func (e *env) implsCommand() *cobra.Command {
	var wanted bool
	return outside(e.symbolAction("impls", "List what implements an interface or a method of one",
		"Each row is <PATH>:<LINE>:<COLUMN>, the kind and the name path of a type that\nimplements the interface, or of a method that implements the method. A row\nfor a value written where the type is expected names what it is inside.\nTypeScript lets a value fit a type without naming it, so its answers are\npartial: they list what names the type.\n\n"+outsideHelp,
		"  List the types that implement an interface:\n    nyte code impls server/store/store.go:Reader",
		func(s codeScope) codeQuestion {
			return codeQuestion{method: "code.implementations", rows: "implementations", line: s.symbol, found: s.reach("implementation", &wanted), outside: wanted}
		}), &wanted)
}

func (e *env) callsCommand() *cobra.Command {
	var callees, wanted bool
	cmd := outside(e.symbolAction("calls", "List every call of a function, or what it calls",
		"Each row is a call: <PATH>:<LINE>:<COLUMN>, in and the name path of the\nfunction the call is in, then that line's text. A call outside any function\nnames what the language server names instead, such as the file. complete\nmeans every file with the function's name in its text was checked.\n\n"+outsideHelp+"\n\nWith --callees each row is a function the symbol's body calls, once: where\nit is declared, wherever that is, its kind and its name path. A call\nthrough a value, such as a parameter that holds a function, is in no row, and\na name several symbols share is refused with the list of them.",
		"  List the calls of a function, each with the function it is in:\n    nyte code calls packages/sdk/src/server/client.ts:connect\n\n  List what a function calls:\n    nyte code calls server/cli/code.go:newCodeScope --callees",
		func(s codeScope) codeQuestion {
			if callees {
				return codeQuestion{method: "code.callees", rows: "callees", line: s.symbol, found: func(r codeResult) string {
					if r.Outside == 0 {
						return counted(len(r.rows), "callee")
					}
					return fmt.Sprintf("%s, %d outside %s", counted(len(r.rows), "callee"), r.Outside, s.shown(""))
				}}
			}
			return codeQuestion{method: "code.callers", rows: "callers", uses: true, line: s.call, found: s.reach("call", &wanted), outside: wanted}
		}), &wanted)
	cmd.Flags().BoolVar(&callees, "callees", false, "list what the symbol calls, not the calls of it")
	takes := cmd.Args
	cmd.Args = func(cmd *cobra.Command, args []string) error {
		if callees && wanted {
			return usageFor(cmd, "--callees lists every callee, wherever it is declared; leave --outside out")
		}
		return takes(cmd, args)
	}
	return cmd
}

// typesCommand asks for the types above a type and for those below it, and
// answers both as one: each row says which it is.
func (e *env) typesCommand() *cobra.Command {
	var wanted bool
	return outside(e.codeCommand("types <SYMBOL>", "List the types a type is a kind of, and the kinds of it",
		"Each row is <PATH>:<LINE>:<COLUMN>, supertype or subtype, the kind and the name\npath: a supertype is a type directly above the symbol, such as an interface\nit satisfies or the class it extends, and a subtype one directly below. A\nlanguage server without a type hierarchy, as the TypeScript ones are,\nanswers unavailable: nyte code impls lists what implements a type there.\n--json prints the server's two results, under supertypes and subtypes.\n\nSupertypes are listed wherever they are declared. Subtypes are listed for\nthe folder's own files: the ones in other files, outside the folder or\nignored by git in it, are counted in the last line, and --outside lists\nthem too.\n\n"+symbolHelp+"\n\n"+answerHelp,
		"  List what a type satisfies and what satisfies it:\n    nyte code types server/store/store.go:Reader",
		one("a symbol"),
		func(cmd *cobra.Command, s codeScope, args []string, limit int) error {
			params, err := s.address(args[0])
			if err != nil {
				return err
			}
			var (
				both     codeResult
				raw      = map[string]jsontext.Value{}
				counts   []string
				none     []string
				beyond   []string
				declared string
				guarded  string
			)
			for _, label := range []string{"supertype", "subtype"} {
				q := codeQuestion{method: "code." + label + "s", params: params, rows: label + "s", asked: args[0], outside: wanted && label == "subtype"}
				r, err := e.ask(cmd.Context(), cmd, s, q)
				if err != nil {
					return err
				}
				raw[q.rows] = r.raw
				counts = append(counts, counted(len(r.rows), label))
				switch {
				case r.Outside == 0:
				case label == "supertype" || wanted:
					beyond = append(beyond, fmt.Sprintf("%d of the %ss outside it", r.Outside, label))
				default:
					beyond = append(beyond, fmt.Sprintf("%d more %ss outside it, which --outside lists", r.Outside, label))
				}
				for _, row := range r.rows {
					row.label = label
					both.rows = append(both.rows, row)
				}
				if r.Answer.State == "unavailable" {
					none = append(none, r.Answer.Reason)
					r.Answer.Unchecked = []codeUnchecked{{What: q.rows, Why: r.Answer.Reason}}
				}
				for _, gap := range r.Answer.Unchecked {
					if !slices.ContainsFunc(both.Answer.Unchecked, func(had codeUnchecked) bool { return reflect.DeepEqual(had, gap) }) {
						both.Answer.Unchecked = append(both.Answer.Unchecked, gap)
					}
				}
				declared, guarded = cmp.Or(declared, r.Answer.Declared), cmp.Or(guarded, r.Answer.Untrusted)
				both.Answer.Checked = cmp.Or(both.Answer.Checked, strings.TrimPrefix(r.Answer.others(), "; "))
			}
			// The answer is as complete as the less complete of the two, and
			// unavailable only when neither has anything.
			switch {
			case len(none) == len(raw):
				both.Answer = codeAnswer{State: "unavailable", Reason: strings.Join(slices.Compact(none), "; ")}
			case len(both.Answer.Unchecked) > 0:
				both.Answer.State = "partial"
			default:
				both.Answer.State = "complete"
			}
			both.Answer.Declared, both.Answer.Untrusted = declared, guarded
			if both.raw, err = json.Marshal(raw, json.Deterministic(true)); err != nil {
				return err
			}
			return e.show(codeQuestion{
				line: func(r codeRow) string { return s.at(r) + " " + r.label + " " + r.Kind + " " + namePath(r) },
				found: func(codeResult) string {
					return strings.Join(append([]string{strings.Join(counts, ", ") + " under " + s.shown("")}, beyond...), "; ")
				},
			}, both, limit)
		}), &wanted)
}

func (e *env) checkCommand() *cobra.Command {
	var severity string
	cmd := e.codeAction("check [<PATH>...]", "Say what is wrong in files, as their language servers find it",
		"Each <PATH> is a file or a folder, and the whole folder is checked when\nthere are none, which is slow in a large one. An error that an edit to one\nfile causes in another is found when both are checked, so name what you\nchanged and what uses it. Nothing is checked unless this is run. Language\nservers check, and so does each checker the folder's .nyte/code.json\ndeclares for the files, such as a linter, once the folder is trusted.\n\nEach row is an error: <PATH>:<LINE>:<COLUMN>, error, the checker's name for\nit as <SOURCE>(<CODE>), and the first line of its message. A declared\nchecker that names no source is named itself, and what one says of a whole\nfolder is a row with the path alone. The one last line says how much was\nchecked, counts the findings that are not listed, and names each checker\nthat ran with its files. So a clean check prints one line. --severity lists\nfindings down to a lower severity. nyte code fix takes a row's place.\n\nExit codes: 0 complete with no errors, 3 errors were found, however much\nwas checked, 4 partial with none found, 5 unavailable.",
		"  Check the files you changed:\n    nyte code check server/cli/code.go server/cli/cli.go\n\n  Check the whole folder, and list warnings too:\n    nyte code check --severity warning",
		func(cmd *cobra.Command, _ []string) error {
			if !slices.Contains(severities, severity) {
				return usageFor(cmd, "--severity is "+printable(severity)+"; give error, warning, information or hint")
			}
			return nil
		},
		func(s codeScope, args []string) (codeQuestion, error) {
			paths := make([]string, len(args))
			for i, arg := range args {
				path, err := s.inside(arg)
				if err != nil {
					return codeQuestion{}, err
				}
				paths[i] = path
			}
			return codeQuestion{
				method: "code.check", params: map[string]any{"paths": paths, "severity": severity}, rows: "diagnostics",
				line: func(r codeRow) string {
					// What a checker says of a folder, as one that only
					// exits with a code does, has no line.
					at := s.shown(r.Path)
					if r.Line > 0 {
						at = s.at(r)
					}
					said, _, _ := strings.Cut(r.Message, "\n")
					return at + " " + strings.TrimSuffix(r.Severity+" "+checkerName(r), " ") + ": " + printable(said)
				},
				found: func(r codeResult) string { return r.checked(slices.Index(severities, severity)) },
			}, nil
		})
	cmd.Flags().StringVar(&severity, "severity", "error", "the least severe `<LEVEL>` to list: error, warning, information or hint")
	return cmd
}

// codeAction is a command that asks the engine one question.
func (e *env) codeAction(use, short, long, example string, takes cobra.PositionalArgs, ask func(codeScope, []string) (codeQuestion, error)) *cobra.Command {
	return e.codeCommand(use, short, long, example, takes, func(cmd *cobra.Command, s codeScope, args []string, limit int) error {
		q, err := ask(s, args)
		if err != nil {
			return err
		}
		r, err := e.ask(cmd.Context(), cmd, s, q)
		if err != nil {
			return err
		}
		return e.show(q, r, limit)
	})
}

// codeCommand is a command of nyte code: it has the options they all have.
func (e *env) codeCommand(use, short, long, example string, takes cobra.PositionalArgs, run func(*cobra.Command, codeScope, []string, int) error) *cobra.Command {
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
			limit := rowLimit
			if all {
				limit = math.MaxInt
			}
			return run(cmd, s, args, limit)
		},
	}
	cmd.Flags().StringVar(&folder, "folder", "", "the `<DIR>` answers cover (default the nearest with .git)")
	cmd.Flags().BoolVar(&all, "all", false, "print every row, and name every file not checked")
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

// found is the last line's words for rows that are places: how many, in how
// many files, and where they were looked for.
func (s codeScope) found(noun, in string) func(codeResult) string {
	return func(r codeResult) string {
		files := map[string]bool{}
		for _, row := range r.rows {
			files[row.Path] = true
		}
		said := counted(len(r.rows), noun)
		if len(r.rows) > 1 && !files[""] {
			said += " in " + counted(len(files), "file")
		}
		return said + " " + in
	}
}

func (s codeScope) at(r codeRow) string {
	return fmt.Sprintf("%s:%d:%d", s.shown(r.Path), r.Line, r.Column)
}

func (s codeScope) place(r codeRow) string {
	text := printable(strings.ReplaceAll(r.Text, "\t", " "))
	switch {
	case r.Twin:
		text = "twin declaration: " + text
	case r.Declaration:
		text = "declaration: " + text
	}
	return s.at(r) + " " + text
}

func (s codeScope) symbol(r codeRow) string { return s.at(r) + " " + r.Kind + " " + namePath(r) }

func (s codeScope) call(r codeRow) string {
	return s.at(r) + " in " + namePath(r) + ": " + printable(strings.ReplaceAll(r.Text, "\t", " "))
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
		if len(r.Lacks) > 0 {
			line += ", lacks " + strings.Join(r.Lacks, " ")
		} else {
			line += ", offers every operation"
		}
	}
	if r.Message != "" {
		line += ": " + printable(r.Message)
	}
	return line
}

// namePath is a symbol's name after the names of what it is inside. A row
// for what has no name of its own, such as a value written where a type is
// expected, is named by what it is inside.
func namePath(r codeRow) string {
	switch {
	case r.Container == "":
		return printable(r.Name)
	case r.Name == "":
		return printable(r.Container)
	}
	return printable(r.Container + "." + r.Name)
}

// checkerName is what a checker calls a finding, as editors write it: the
// part of the checker that found it, and its code there. A finding with no
// such part, as one of a checker a folder declares that only prints lines or
// exits with a code, is named by the checkers that found it.
func checkerName(r codeRow) string {
	source := cmp.Or(r.Source, strings.Join(r.Checkers, "+"))
	switch {
	case r.Code == "" || r.Code == source:
		return printable(source)
	case source == "":
		return printable(r.Code)
	}
	return printable(source + "(" + r.Code + ")")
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

// checked is the last line's words for a check: the findings listed, by
// severity down to the least one asked for, those not listed, and each
// checker that ran.
func (r codeResult) checked(least int) string {
	if len(r.Checkers) == 0 {
		return "nothing was checked"
	}
	listed, rest := []string{counted(r.Counts.Errors, "error")}, []string{}
	for i, n := range []int{r.Counts.Warnings, r.Counts.Information, r.Counts.Hints} {
		said := counted(n, severities[i+1])
		if severities[i+1] == "information" {
			said = strconv.Itoa(n) + " information"
		}
		switch {
		case n == 0:
		case i+1 <= least:
			listed = append(listed, said)
		default:
			rest = append(rest, said)
		}
	}
	said := strings.Join(listed, ", ")
	if len(rest) > 0 {
		said += "; " + strings.Join(rest, ", ") + " not listed"
	}
	ran := make([]string, len(r.Checkers))
	for i, checker := range r.Checkers {
		ran[i] = printable(checker.Name) + " checked " + counted(checker.Files, "file")
	}
	return said + "; " + strings.Join(ran, ", ")
}

// ask calls the engine and reads its answer.
func (e *env) ask(ctx context.Context, cmd *cobra.Command, s codeScope, q codeQuestion) (codeResult, error) {
	p, err := e.paths()
	if err != nil {
		return codeResult{}, err
	}
	params := maps.Clone(q.params)
	params["folder"] = s.folder
	if q.outside {
		params["outside"] = true
	}
	editing := q.edit != nil && !q.edit.plan

	ctx, release := signal.NotifyContext(ctx, os.Interrupt)
	defer release()
	raw, err := call(ctx, p, q.method, params, codeWithin, nil)
	switch {
	case ctx.Err() != nil && editing:
		return codeResult{}, stopped("Stopped waiting. The edit may still be made: git diff shows what changed.")
	case ctx.Err() != nil:
		return codeResult{}, stopped("Stopped waiting.")
	case err != nil:
		return codeResult{}, q.refused(cmd, s, err, editing)
	}

	r := codeResult{raw: raw}
	var parts map[string]jsontext.Value
	if err := json.Unmarshal(raw, &parts); err != nil {
		return r, fmt.Errorf("read the result of %s: %w", q.method, err)
	}
	if err := errors.Join(json.Unmarshal(raw, &r), json.Unmarshal(parts[q.rows], &r.rows)); err != nil {
		return r, fmt.Errorf("read the result of %s: %w", q.method, err)
	}
	return r, nil
}

// show prints an answer.
func (e *env) show(q codeQuestion, r codeResult, limit int) error {
	return e.print(r, q.text(r, limit))
}

// print writes an answer, as text or as the server gave it, and ends the
// command by how much the answer says was checked.
func (e *env) print(r codeResult, text string) (err error) {
	if e.json {
		err = e.printJSON(r.raw)
	} else {
		_, err = fmt.Fprint(e.stdout, text)
	}
	switch {
	case err != nil:
		return err
	case r.Answer.State == "unavailable":
		return unfinished(exitUnavailable)
	case r.Counts.Errors > 0:
		return unfinished(exitFound)
	case r.Answer.State != "complete":
		return unfinished(exitPartial)
	}
	return nil
}

// text is an answer as a command prints it: its rows, up to the limit, then
// the one line that says how much was checked.
func (q codeQuestion) text(r codeResult, limit int) string {
	if r.Answer.State == "unavailable" && q.edit != nil {
		return q.edit.declined(r, r.Answer.unused())
	}
	printed := q.printed(r, limit)
	return printed.rows + printed.last
}

// codeText is an answer as it is printed: its rows, and its last line.
type codeText struct{ rows, last string }

// lastLine says how much was checked, after what was found.
func (a codeAnswer) lastLine(found string) string {
	if a.State == "unavailable" {
		return "unavailable: " + printable(a.Reason) + a.unused() + "\n"
	}
	var out strings.Builder
	out.WriteString(a.State + ": " + found)
	for i, gap := range a.Unchecked {
		lead := "; "
		if i == 0 {
			lead = "; not checked: "
		}
		out.WriteString(lead + printable(gap.What) + " (" + printable(gap.Why) + ")")
	}
	out.WriteString(a.others() + a.unused() + "\n")
	return out.String()
}

// others returns the trailing count of longer symbol paths omitted when an exact match won.
func (a codeAnswer) others() string {
	last := a.Checked
	if i := strings.LastIndex(last, "; "); i >= 0 {
		last = last[i+2:]
	}
	if strings.Contains(last, " other symbol ends in ") || strings.Contains(last, " other symbols end in ") ||
		strings.HasPrefix(last, "read at ") && strings.HasSuffix(last, " places it is written") {
		return "; " + printable(last)
	}
	return ""
}

// unused is what the folder has and was not used for the answer, which ends its
// last line, whatever the answer is.
func (a codeAnswer) unused() string {
	var said strings.Builder
	for _, left := range []string{a.Untrusted, a.Declared} {
		if left != "" {
			said.WriteString("; " + printable(left))
		}
	}
	return said.String()
}

// printed is the answer's rows, up to limit, and its last line, apart.
func (q codeQuestion) printed(r codeResult, limit int) codeText {
	if r.Answer.State == "unavailable" {
		return codeText{last: r.Answer.lastLine("")}
	}

	rows := r.rows
	printed, left := rows, ""
	switch {
	case q.edit != nil && !q.edit.plan && !r.Applied:
		// The rows of an edit that wasn't made are what it would change.
		printed = nil
	case len(rows) <= limit || q.edit != nil && q.edit.plan:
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
	for _, row := range printed {
		out.WriteString(q.line(row) + "\n")
	}
	if q.edit != nil && len(r.Result) > 0 {
		out.WriteString(answered(r.Result) + "\n")
	}
	out.WriteString(r.Answer.left(limit, func(path string) string { return path }))
	said := q.found(r)
	if r.shared > 0 {
		said += fmt.Sprintf("; of %d declarations with uses in common, as an interface's method and what implements it have; a row is a use of one of them or more", r.shared)
	}
	if left != "" {
		said += "; " + left + ", --all prints every row"
	}
	return codeText{out.String(), r.Answer.lastLine(said)}
}

// planAgain is the command as it was given, asking for a plan.
func planAgain(cmd *cobra.Command) []string {
	argv := append(strings.Fields(cmd.CommandPath()), cmd.Flags().Args()...)
	cmd.Flags().Visit(func(flag *pflag.Flag) {
		name, value := "--"+flag.Name, flag.Value.String()
		switch {
		case slices.Contains([]string{"expect", "partial", "plan"}, flag.Name), cmd.InheritedFlags().Lookup(flag.Name) != nil:
		case value == "true" && flag.Value.Type() == "bool":
			argv = append(argv, name)
		case flag.Value.Type() == "stringSlice":
			// It writes itself as it is given, in brackets.
			argv = append(argv, name, value[1:len(value)-1])
		case flag.Value.Type() == "stringArray":
			for _, one := range flag.Value.(pflag.SliceValue).GetSlice() {
				argv = append(argv, name, one)
			}
		default:
			argv = append(argv, name, value)
		}
	})
	return append(argv, "--plan")
}

// refused writes what a question failed with as a failure of the command. A
// refusal that lists symbols, as one for a name several share does, keeps
// the list one to a line, with paths as the command prints them. A question
// that may have changed files before its answer was lost says where to look.
func (q codeQuestion) refused(cmd *cobra.Command, s codeScope, err error, editing bool) error {
	gitDiff := []string{"git", "diff"}
	if rel, err := filepath.Rel(s.folder, s.cwd); err != nil || !filepath.IsLocal(rel) {
		gitDiff = []string{"git", "-C", s.folder, "diff"}
	}
	failed, ok := errors.AsType[*failure](err)
	if ok && editing && failed.reason == reasonUnknown {
		failed.next = []step{{label: "The edit may still be made. See what changed", argv: gitDiff}}
		return failed
	}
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
			refused:  failed.refused,
			several:  true,
			headline: "Can't choose a symbol: " + printable(several),
			rows:     listed,
			next:     []step{{label: "Address one of them", argv: append(command, address)}},
			data:     map[string]any{"matches": matches},
		}
	case failed.refused.Code == api.CodeNotFound && q.asked != "":
		return &failure{
			reason:   failed.reason,
			refused:  failed.refused,
			headline: "Can't find the symbol " + printable(q.asked),
			rows:     append([]row{{"Server reported", printable(said)}}, listed...),
			next:     []step{{label: "Look for it by part of its name", argv: []string{"nyte", "code", "symbols", name[strings.LastIndexByte(name, '.')+1:]}}},
		}
	case failed.refused.Code == api.CodeConflict && q.edit != nil:
		// A conflict found before anything changed says so. One found while
		// the edit was being made leaves some of it made.
		next := step{label: "See what changed", argv: gitDiff}
		if strings.HasSuffix(said, "nothing was changed") {
			next = step{label: "Plan it again", argv: planAgain(cmd)}
		}
		return &failure{
			reason:   failed.reason,
			refused:  failed.refused,
			headline: "Couldn't make the edit: the Nyte server found a conflict",
			rows:     []row{{"Server reported", printable(said)}},
			next:     []step{next},
		}
	}
	return &failure{
		reason:   failed.reason,
		refused:  failed.refused,
		headline: failed.headline,
		rows:     append([]row{{"Server reported", printable(said)}}, listed...),
		next:     []step{{label: "See what it takes", argv: append(command, "--help")}},
	}
}
