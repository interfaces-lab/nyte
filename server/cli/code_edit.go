package cli

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf16"

	"github.com/spf13/cobra"
	"github.com/spf13/pflag"
)

const (
	rangeHelp = `<RANGE> is <PATH>:<LINE>-<LINE>, those lines whole, or
<PATH>:<LINE>:<COLUMN>-<LINE>:<COLUMN>, from a place to the place just after
the last character, or <PATH>:<LINE>:<COLUMN>, a place alone. Lines and
columns count from 1, columns in UTF-16 units, so a tab is one column.`

	editMadeHelp = `The edit is made in every file, and each row is <PATH>: the number of edits
made there, or created for a file it makes. Nothing is checked afterwards.
A partial answer changes nothing unless --partial is given, and the last
line says so. --plan changes nothing and prints the edit as a diff, with an
ID in the last line: --expect <ID> then makes the edit only if it is still
that one. The diff's paths are relative to the folder, so git apply takes it
there, and below the top of a repository the last line names the command
that does.`

	editHelp = editMadeHelp + `

The last line says how much was checked: complete, partial with what was not
and why, or unavailable with why. An edit is unavailable when the language
server lacks the operation, as the TypeScript ones do, when it refuses, in
its words, or when it needs an option, which the line names. Nothing changes
then, and a retry answers the same. Code that is as asked already is complete:
nothing to change. Exit codes: 0 complete, 4 partial, 5 unavailable.`
)

// codeEdit is a command that edits, and how it was asked: to plan the edit
// and change nothing, or to make it.
type codeEdit struct {
	cmd  *cobra.Command
	plan bool
}

// codeInput is something a provider asks before it does an action.
type codeInput struct {
	Name        string   `json:"name"`
	Description string   `json:"description"`
	Kind        string   `json:"kind"`
	Required    bool     `json:"required"`
	Default     string   `json:"default"`
	Options     []string `json:"options"`
	Error       string   `json:"error"`
}

// answersInput annotates an option with the input of another name it answers.
const answersInput = "nyte_input"

// chosenAction names one action among several a provider offers.
type chosenAction struct{ kind, title string }

var rangeArgument = regexp.MustCompile(`^(.+?):(\d+)(?::(\d+))?(?:-(\d+)(?::(\d+))?)?$`)

func (c *chosenAction) options(cmd *cobra.Command) {
	cmd.Flags().StringVar(&c.kind, "kind", "", "take the action of `<KIND>`, or of a kind under it, as actions lists them")
	cmd.Flags().StringVar(&c.title, "title", "", "take the action with `<TITLE>`, where several have the kind")
}

// value is what answers an input, as a usage line writes it.
func (in codeInput) value() string {
	switch {
	case in.Kind == "file":
		return "<FILE>"
	case in.Kind == "enum" && len(in.Options) > 0:
		return printable(strings.Join(in.Options, "|"))
	}
	return "<VALUE>"
}

// asked is an input as a row or a last line names it: the option that
// answers it, and the provider's words for what it is. A file's are left
// out: a provider asks for a URI, and the option takes a path.
func (in codeInput) asked(option string) string {
	var said []string
	if in.Description != "" && in.Kind != "file" {
		said = append(said, printable(in.Description))
	}
	if in.Default != "" {
		said = append(said, "default "+printable(in.Default))
	}
	if len(said) == 0 {
		return option
	}
	return option + " (" + strings.Join(said, ", ") + ")"
}

// actionLine is an action a provider offers, as actions prints one and as
// act takes one: its kind, then its title.
func actionLine(r codeRow) string {
	kind := r.Kind
	if kind == "" {
		kind = "(no kind)"
	}
	said := []string{printable(kind) + ": " + printable(r.Title)}
	if r.Disabled != "" {
		said[0] += " (disabled: " + printable(r.Disabled) + ")"
	}
	for _, in := range r.Inputs {
		needs := "takes "
		if in.Required {
			needs = "needs "
		}
		said = append(said, needs+in.asked("--input "+printable(in.Name)+"="+in.value()))
	}
	return strings.Join(said, "; ")
}

// answered is what a provider's command answered in place of an edit, as one
// line: a string as it is, anything else as JSON.
func answered(result jsontext.Value) string {
	var text string
	if json.Unmarshal(result, &text) == nil {
		return printable(text)
	}
	return printable(string(result))
}

// option is how the command takes what a provider asks for: the option, and
// how its usage is written. That is the command's own option of the input's
// name, or --input where the command takes any. Another command has no way
// to answer it, and act has.
func (edit *codeEdit) option(in codeInput) (name, usage string) {
	if edit.cmd.Flags().Lookup("input") != nil {
		return "--input " + printable(in.Name), "--input " + printable(in.Name) + "=" + in.value()
	}
	// An option answers the input of its own name, or the one it is
	// annotated with where an option for a list is named for one of them.
	var option, value string
	edit.cmd.Flags().VisitAll(func(flag *pflag.Flag) {
		if flag.Name == in.Name || slices.Contains(flag.Annotations[answersInput], in.Name) {
			option = "--" + flag.Name
			value, _ = pflag.UnquoteUsage(flag)
		}
	})
	if option == "" {
		return printable(in.Name), printable(in.Name) + ", which nyte code act takes as --input " + printable(in.Name) + "=" + in.value()
	}
	return option, option + " " + value
}

// declined is the answer of an edit that was neither planned nor made: the
// actions there were, when the provider had not one to take, then the one
// line that says why, by the options that would change the answer.
func (edit *codeEdit) declined(r codeResult, declared string) string {
	// A fix is named with what it fixes where the fixes there are for
	// different findings. Actions are told apart by kind, or by title where
	// several have a kind.
	var (
		out    strings.Builder
		kinds  = map[string]bool{}
		shared bool
		fixes  = map[string]bool{}
	)
	for _, action := range r.Actions {
		shared = shared || kinds[action.Kind]
		kinds[action.Kind], fixes[action.Fixes] = true, true
	}
	for _, action := range r.Actions {
		row := actionLine(action)
		if said, _, _ := strings.Cut(action.Fixes, "\n"); len(fixes) > 1 && said != "" {
			row += "; fixes: " + printable(said)
		}
		out.WriteString(row + "\n")
	}
	// A reason names what a caller does next by its method.
	why := strings.NewReplacer("; code.check lists", "; nyte code check lists", "; code.move moves", "; nyte code move moves").Replace(printable(r.Answer.Reason))
	switch {
	case len(r.Inputs) > 0:
		lacks := make([]string, len(r.Inputs))
		for i, in := range r.Inputs {
			name, usage := edit.option(in)
			lacks[i] = printable(r.Answer.Provider) + " refuses " + name + ": " + printable(in.Error)
			if in.Error == "not given" {
				lacks[i] = printable(r.Answer.Provider) + " needs " + in.asked(usage)
			} else if len(in.Options) > 0 {
				lacks[i] += ", one of: " + printable(strings.Join(in.Options, ", "))
			}
		}
		why = strings.Join(lacks, "; ")
	case len(r.Actions) > 0:
		// The reason ends in what a caller of the method does next.
		if at := strings.LastIndex(why, "; "); at >= 0 {
			why = why[:at]
		}
		switch {
		case len(kinds) == 1 && len(r.Actions) > 1:
			why += "; --title <TITLE> takes one of the rows above"
		case shared:
			why += "; --kind <KIND> takes one of the rows above, with --title <TITLE> where several have the kind"
		default:
			why += "; --kind <KIND> takes one of the rows above"
		}
	}
	return out.String() + "unavailable: " + why + "; nothing changed" + declared + "\n"
}

// span reads a range argument: whole lines, a range between two places, or
// a place alone.
func (s codeScope) span(arg string) (map[string]any, error) {
	malformed := usage(printable(arg)+" is no range, as price.go:8-14, price.go:8:2-14:3 or price.go:8:2 is", "nyte", "code", "--help")
	// A place has a column and no end. An end has a column when the start
	// has one.
	at := rangeArgument.FindStringSubmatch(arg)
	if len(at) == 0 || at[4] == "" && at[3] == "" || at[4] != "" && (at[3] == "") != (at[5] == "") {
		return nil, malformed
	}
	path, err := s.inside(at[1])
	if err != nil {
		return nil, err
	}
	var n [4]int
	for i, digits := range at[2:] {
		if digits == "" {
			continue
		}
		if n[i], err = strconv.Atoi(digits); err != nil || n[i] < 1 {
			return nil, malformed
		}
	}
	line, column, endLine, endColumn := n[0], n[1], n[2], n[3]
	switch {
	case endLine == 0:
		return map[string]any{"path": path, "line": line, "column": column}, nil
	case endLine < line || endLine == line && endColumn != 0 && endColumn < column:
		return nil, usage(printable(arg)+" ends before it starts", "nyte", "code", "--help")
	case column != 0:
		return map[string]any{"path": path, "line": line, "column": column, "end_line": endLine, "end_column": endColumn}, nil
	}

	// Whole lines end just after the last character of the last one, which
	// only the file says.
	text, err := os.ReadFile(filepath.Join(s.folder, filepath.FromSlash(path)))
	if err != nil {
		return nil, usage("Can't read "+printable(at[1])+" to find where line "+at[4]+" ends", "nyte", "code", "--help")
	}
	lines := strings.Split(strings.TrimSuffix(string(text), "\n"), "\n")
	if endLine > len(lines) {
		return nil, usage(printable(at[1])+" has "+counted(len(lines), "line")+", and the range ends at line "+at[4], "nyte", "code", "--help")
	}
	last := strings.TrimSuffix(lines[endLine-1], "\r")
	return map[string]any{"path": path, "line": line, "column": 1, "end_line": endLine, "end_column": len(utf16.Encode([]rune(last))) + 1}, nil
}

// editAction is a command that asks for an edit and makes it, or with --plan
// prints it and changes nothing.
func (e *env) editAction(use, short, long, example string, takes cobra.PositionalArgs, ask func(codeScope, []string) (codeQuestion, error)) *cobra.Command {
	var (
		edit    codeEdit
		expect  string
		partial bool
	)
	edit.cmd = e.codeAction(use, short, long, example, takes, func(s codeScope, args []string) (codeQuestion, error) {
		q, err := ask(s, args)
		if err != nil {
			return q, err
		}
		q.edit, q.rows = &edit, "changes"
		q.params["plan"], q.params["expect"], q.params["partial"] = edit.plan, expect, partial
		q.line = func(r codeRow) string {
			switch {
			case edit.plan:
				return strings.TrimSuffix(r.Diff, "\n")
			case r.Operation == "move" && r.Edits == 0:
				return s.shown(r.From) + ": moved to " + s.shown(r.Path)
			case r.Operation == "move":
				return s.shown(r.From) + ": moved to " + s.shown(r.Path) + ", " + counted(r.Edits, "edit")
			case r.Operation != "":
				return s.shown(r.Path) + ": " + r.Operation + "d"
			}
			return s.shown(r.Path) + ": " + counted(r.Edits, "edit")
		}
		q.found = func(r codeResult) string {
			edits, moves, files := 0, 0, 0
			for _, row := range r.rows {
				edits += row.Edits
				if row.Operation == "move" {
					moves++
				}
				if row.Operation != "move" || row.Edits > 0 {
					files++
				}
			}
			what := counted(edits, "edit") + " in " + counted(files, "file")
			switch {
			case moves > 0 && files == 0:
				what = counted(moves, "move")
			case moves > 0:
				what = counted(moves, "move") + " and " + what
			}
			// An edit of several files says how many it leaves alone.
			rest := ""
			if r.Unchanged > 0 {
				rest = ", " + counted(r.Unchanged, "file") + " left as they are"
			}
			switch {
			case len(r.rows) == 0 && len(r.Result) > 0:
				return "nothing changed; the line above is what " + printable(r.Answer.Provider) + " answered"
			case len(r.rows) == 0 && r.Unchanged > 0:
				return "nothing to change in " + counted(r.Unchanged, "file")
			case len(r.rows) == 0:
				return "nothing to change"
			case r.Applied:
				what += " made" + rest
			case !edit.plan:
				return "nothing changed; --partial makes the " + what
			case s.cwd != s.folder:
				what += " planned as " + r.ID + rest + "; nothing changed; git -C " + s.shown("") + " apply takes the diff"
			default:
				what += " planned as " + r.ID + rest + "; nothing changed"
			}
			if r.Leaves != "" {
				what += "; " + printable(r.Leaves)
			}
			// A move says what the language servers said of it, which no row does.
			if moves > 0 && r.Answer.Checked != "" {
				what += "; " + printable(r.Answer.Checked)
			}
			return what
		}
		return q, nil
	})
	edit.cmd.Flags().BoolVar(&edit.plan, "plan", false, "change nothing, and print the edit as a diff")
	edit.cmd.Flags().StringVar(&expect, "expect", "", "make the edit only if it is still the one --plan named `<ID>`")
	edit.cmd.Flags().BoolVar(&partial, "partial", false, "make the edit even when the answer is partial")
	return edit.cmd
}

func (e *env) extractCommand() *cobra.Command {
	var (
		to, name string
		chosen   chosenAction
	)
	cmd := e.editAction("extract <RANGE>", "Extract code to a function, method, variable, constant or file",
		"The code in <RANGE> becomes something new, which the rest then uses. --to\nsays what: function, method, variable or constant, or file for whole\ndeclarations. Without --to the range must offer one thing to extract to:\nwhen it offers several, as statements in a method do, they are listed and\nnone is taken. --name names what is made. Without it the language server\nnames it, as gopls names a function newFunction. A file is named by the\nlanguage server alone.\n\nStatements are taken whole and an expression exactly: a range that cuts\none is refused in the language server's words.\n\n"+rangeHelp+"\n\n"+editHelp,
		"  Extract lines to a function, and name it:\n    nyte code extract price.go:11-13 --to function --name clamp\n\n  Extract an expression to a constant:\n    nyte code extract shapes.go:49:9-49:16 --to constant --name hour\n\n  See the edit first:\n    nyte code extract price.go:11-13 --to function --plan",
		one("a range"),
		func(s codeScope, args []string) (codeQuestion, error) {
			params, err := s.span(args[0])
			if err != nil {
				return codeQuestion{}, err
			}
			params["to"], params["name"], params["kind"], params["title"] = to, name, chosen.kind, chosen.title
			return codeQuestion{method: "code.extract", params: params}, nil
		})
	cmd.Flags().StringVar(&to, "to", "", "extract to `<WHAT>`: function, method, variable, constant or file")
	cmd.Flags().StringVar(&name, "name", "", "the `<NAME>` of what is made")
	chosen.options(cmd)
	return cmd
}

func (e *env) inlineCommand() *cobra.Command {
	var chosen chosenAction
	cmd := e.editAction("inline <SYMBOL>", "Replace a call by the function's body, or a use by its value",
		"The call or the use of a variable at <SYMBOL> is replaced by what it stands\nfor. gopls replaces that one call or use and leaves the declaration, so\naddress the call by its place: a name path is where the symbol is declared,\nand gopls offers nothing there. A call whose body can't be written at the\ncall is refused in the language server's words.\n\n"+symbolHelp+"\n\n"+editHelp,
		"  Inline the call at a place:\n    nyte code inline price.go:17:28\n\n  See the edit first:\n    nyte code inline price.go:17:28 --plan",
		one("a symbol"),
		func(s codeScope, args []string) (codeQuestion, error) {
			params, err := s.address(args[0])
			if err != nil {
				return codeQuestion{}, err
			}
			params["kind"], params["title"] = chosen.kind, chosen.title
			return codeQuestion{method: "code.inline", params: params, asked: args[0]}, nil
		})
	chosen.options(cmd)
	return cmd
}

func (e *env) moveCommand() *cobra.Command {
	var (
		to     string
		chosen chosenAction
	)
	cmd := e.editAction("move <SYMBOL> --to <FILE>", "Move a declaration to another file, and fix what uses it",
		"The declaration goes to <FILE>, which is made when it is not there. The\nlanguage server says what goes with it and what changes where it is used:\ngopls takes a type's methods along, and for a file in another package\nwrites the uses and their imports again. What the language server is known\nto leave undone ends the last line: gopls leaves the doc comment behind.\n\n"+symbolHelp+"\n\n"+editHelp,
		"  Move a function to a file of the same package:\n    nyte code move shapes.go:Describe --to describe.go\n\n  See the edit first:\n    nyte code move shapes.go:Describe --to store/store.go --plan",
		one("a symbol"),
		func(s codeScope, args []string) (codeQuestion, error) {
			params, err := s.address(args[0])
			if err != nil {
				return codeQuestion{}, err
			}
			if to != "" {
				if params["to"], err = s.inside(to); err != nil {
					return codeQuestion{}, err
				}
			}
			params["kind"], params["title"] = chosen.kind, chosen.title
			return codeQuestion{method: "code.move", params: params, asked: args[0]}, nil
		})
	cmd.Flags().StringVar(&to, "to", "", "the `<FILE>` the declaration goes to")
	chosen.options(cmd)
	return cmd
}

func (e *env) relocateCommand() *cobra.Command {
	return e.editAction("relocate <PATH> <NEW_PATH>", "Move a file or a folder, and update what refers to it",
		"<PATH>, a file or a folder, goes to <NEW_PATH>, and the folders on the way\nare made. The language servers that serve what moves say what refers to it,\nsuch as the imports of other files, and that is updated in the same edit. A\nmoved file's row is <PATH>: moved to <NEW_PATH>, and each file updated has a\nrow of its own. The last line says what the language servers said: one that\ndoes not handle such a move, or is not installed, updates nothing, as tsc\n--lsp does for a folder and gopls for anything. One that can't start or\nanswer makes the answer partial. A file open with unsaved changes moves\nwith them, and a <NEW_PATH> that is there is refused. nyte code move moves\na declaration to another file.\n\n"+editMadeHelp+"\n\nThe last line says how much was checked: complete, or partial with what\ncould not be asked and why. A move is never unavailable: a file no language\nserver serves moves with nothing to update. Exit codes: 0 complete,\n4 partial.",
		"  Move a file into a folder, and update its imports:\n    nyte code relocate src/util.ts src/lib/util.ts\n\n  See the move first, then make exactly that one:\n    nyte code relocate src/lib src/shared --plan\n    nyte code relocate src/lib src/shared --expect 1d8785a544ea4dcb",
		func(cmd *cobra.Command, args []string) error {
			if len(args) == 2 && args[0] != "" && args[1] != "" {
				return nil
			}
			return usageFor(cmd, cmd.CommandPath()+" takes a path and where it goes")
		},
		func(s codeScope, args []string) (codeQuestion, error) {
			path, err := s.inside(args[0])
			if err != nil {
				return codeQuestion{}, err
			}
			to, err := s.inside(args[1])
			if err != nil {
				return codeQuestion{}, err
			}
			return codeQuestion{method: "code.relocate", params: map[string]any{"path": path, "to": to}}, nil
		})
}

func (e *env) signatureCommand() *cobra.Command {
	var (
		remove, order, add, results []string
		unused                      bool
	)
	cmd := e.editAction("signature <SYMBOL>", "Remove or reorder a function's parameters, in every call too",
		"--remove drops parameters, and --order gives every parameter that stays, in\nits new order. A parameter is its name, or its number counted from 1. Every\ncall changes with the function. gopls removes a parameter only when the\nfunction still builds without it, and says what fails otherwise.\n\n--unused removes the one parameter at <SYMBOL>, given as its place, that\nthe function never uses. --add and --results are passed to the language\nserver as given: gopls refuses to add a parameter and to change results. A\nparameter is renamed with nyte code rename.\n\n"+symbolHelp+"\n\n"+editHelp,
		"  Remove a parameter by name:\n    nyte code signature price.go:Total --remove label\n\n  Swap the first two of three parameters:\n    nyte code signature price.go:Total --order 2,1,3\n\n  Remove the unused parameter at a place:\n    nyte code signature shapes.go:53:32 --unused",
		func(cmd *cobra.Command, args []string) error {
			switch {
			case len(args) != 1 || args[0] == "":
				return usageFor(cmd, cmd.CommandPath()+" takes a symbol")
			case unused && !placeArgument.MatchString(args[0]):
				return usageFor(cmd, "--unused takes the parameter's place, <PATH>:<LINE>:<COLUMN>, and got "+printable(args[0]))
			case !unused && len(remove)+len(order)+len(add)+len(results) == 0:
				return usageFor(cmd, cmd.CommandPath()+" takes --remove, --order, --add, --results or --unused")
			}
			return nil
		},
		func(s codeScope, args []string) (codeQuestion, error) {
			params, err := s.address(args[0])
			if err != nil {
				return codeQuestion{}, err
			}
			// An empty list is not an absent one: an order with nothing in
			// it leaves every parameter out.
			for name, given := range map[string][]string{"remove": remove, "order": order, "add": add, "results": results} {
				if len(given) > 0 {
					params[name] = given
				}
			}
			params["unused"] = unused
			return codeQuestion{method: "code.signature", params: params, asked: args[0]}, nil
		})
	cmd.Flags().StringSliceVar(&remove, "remove", nil, "drop `<PARAMETERS>`, each a name or a number, with commas between")
	cmd.Flags().StringSliceVar(&order, "order", nil, "the `<PARAMETERS>` that stay, in their new order")
	cmd.Flags().StringArrayVar(&add, "add", nil, "add `<PARAMETER>`, as the language writes one; repeat for more")
	cmd.Flags().StringSliceVar(&results, "results", nil, "the `<RESULTS>` in their new order, by number, or new ones")
	cmd.Flags().BoolVar(&unused, "unused", false, "remove the parameter at the place, which the function never uses")
	return cmd
}

func (e *env) actionsCommand() *cobra.Command {
	var kinds []string
	cmd := e.codeAction("actions <RANGE>", "List what the language server offers to do at a place",
		"Each row is an action the language server offers for <RANGE>: its kind, a\ncolon and its title, then why it is disabled, and each thing it asks first,\nas the --input that answers it. nyte code act takes one by its kind.\nextract, inline, move and signature take the ones they are named for. A fix\nthe language server offers only for an error it is told of is not listed.\n\n"+rangeHelp+"\n\n"+answerHelp,
		"  See what can be done at a place:\n    nyte code actions shapes.go:40:9\n\n  List only the refactorings a range offers:\n    nyte code actions shapes.go:19-21 --kinds refactor",
		one("a range"),
		func(s codeScope, args []string) (codeQuestion, error) {
			params, err := s.span(args[0])
			if err != nil {
				return codeQuestion{}, err
			}
			if len(kinds) > 0 {
				params["kinds"] = kinds
			}
			return codeQuestion{
				method: "code.actions", params: params, rows: "actions",
				line:  actionLine,
				found: func(r codeResult) string { return counted(len(r.rows), "action") + " at " + printable(args[0]) },
			}, nil
		})
	cmd.Flags().StringSliceVar(&kinds, "kinds", nil, "list only actions of `<KINDS>` and the kinds under them, such as refactor")
	return cmd
}

func (e *env) actCommand() *cobra.Command {
	var (
		cmd    *cobra.Command
		chosen chosenAction
		inputs []string
	)
	cmd = e.editAction("act <RANGE>", "Do one thing the language server offers at a place",
		"The action nyte code actions lists for <RANGE> with --kind, or a kind under\nit, is taken: its edit is made, or printed with --plan. --title says which\nwhere several have the kind. --input answers what the action asks, by the\nname its row gives, and a file is a path like any other. An action that\nanswers with something that is not an edit prints that, and changes\nnothing. To learn its edit an action's command is run, also with --plan:\nwhat else the command does, it does.\n\n"+rangeHelp+"\n\n"+editHelp,
		"  Fill in the fields of a struct literal:\n    nyte code act shapes.go:40:9 --kind refactor.rewrite.fillStruct\n\n  Answer what an action asks:\n    nyte code act shapes.go:40:6 --kind refactor.move --input to=config.go",
		one("a range"),
		func(s codeScope, args []string) (codeQuestion, error) {
			params, err := s.span(args[0])
			if err != nil {
				return codeQuestion{}, err
			}
			answers := map[string]string{}
			for _, input := range inputs {
				name, value, found := strings.Cut(input, "=")
				if !found || name == "" {
					return codeQuestion{}, usageFor(cmd, "--input takes <NAME>=<VALUE>, and got "+printable(input))
				}
				answers[name] = value
			}
			// A file is given like every path, from the working directory,
			// and the server takes it from the folder. Which inputs are
			// files only the action says.
			if s.cwd != s.folder && len(answers) > 0 {
				offered, err := e.ask(cmd.Context(), cmd, s, codeQuestion{method: "code.actions", params: params, rows: "actions"})
				if err != nil {
					return codeQuestion{}, err
				}
				files := map[string]bool{}
				for _, action := range offered.rows {
					for _, in := range action.Inputs {
						taken := (action.Kind == chosen.kind || strings.HasPrefix(action.Kind, chosen.kind+".")) && (chosen.title == "" || chosen.title == action.Title)
						files[in.Name] = files[in.Name] || taken && in.Kind == "file"
					}
				}
				for name, value := range answers {
					if !files[name] {
						continue
					}
					if answers[name], err = s.inside(value); err != nil {
						return codeQuestion{}, err
					}
				}
			}
			params["kind"], params["title"], params["inputs"] = chosen.kind, chosen.title, answers
			return codeQuestion{method: "code.act", params: params}, nil
		})
	chosen.options(cmd)
	cmd.Flags().StringArrayVar(&inputs, "input", nil, "answer what the action asks, as `<NAME>=<VALUE>`; repeat for more")
	return cmd
}
