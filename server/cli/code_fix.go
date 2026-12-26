package cli

import (
	"slices"
	"strings"

	"github.com/spf13/cobra"
)

func (e *env) fixCommand() *cobra.Command {
	var (
		code   string
		chosen chosenAction
	)
	// A finding is a place, as check prints one. Anything else is a path to
	// fix all in.
	place := func(args []string) bool { return len(args) == 1 && placeArgument.MatchString(args[0]) }
	cmd := e.editAction("fix [<PATH>[:<LINE>:<COLUMN>]]", "Fix what a language server finds wrong, at a place or all it can",
		"With <PATH>:<LINE>:<COLUMN>, the place nyte code check lists a finding at,\nthe language server's fix for that finding is made. One fix is taken.\nSeveral are listed, each as its kind and its title, and none is taken:\n--title takes one. --code says which finding is meant where several are at\nthe place, by its code or its source as check prints them. A finding the\nlanguage server has no fix for answers unavailable, as most TypeScript errors\ndo, and is then fixed by hand. So does a place with no finding.\n\nWith a file or a folder, or with nothing for the whole folder, everything\nthe language server fixes in one go is fixed, and the last line counts the\nfiles left as they are. What is in that is the language server's to say:\ngopls puts few of its fixes there. A finding of a checker the folder\ndeclares is not fixed here.\n\n"+editHelp,
		"  Fix the finding check lists at a place:\n    nyte code fix broken/broken.go:15:9\n\n  Take one of several fixes by its title:\n    nyte code fix auto.ts:3:22 --title 'Add import from \"./shapes\"'\n\n  Fix all the language server can in a folder:\n    nyte code fix vetme",
		func(cmd *cobra.Command, args []string) error {
			switch {
			case len(args) > 1 || slices.Contains(args, ""):
				return usageFor(cmd, cmd.CommandPath()+" takes at most one place or path, which isn't empty")
			case !place(args) && code+chosen.kind+chosen.title != "":
				return usageFor(cmd, "--code, --kind and --title choose a fix for one finding; give its place, <PATH>:<LINE>:<COLUMN>")
			}
			return nil
		},
		func(s codeScope, args []string) (codeQuestion, error) {
			if place(args) {
				params, err := s.address(args[0])
				if err != nil {
					return codeQuestion{}, err
				}
				params["code"], params["kind"], params["title"] = code, chosen.kind, chosen.title
				return codeQuestion{method: "code.fix", params: params}, nil
			}
			q := codeQuestion{method: "code.fix", params: map[string]any{}}
			if len(args) == 0 {
				return q, nil
			}
			if _, line, found := strings.CutLast(args[0], ":"); found && line != "" && strings.Trim(line, "0123456789") == "" {
				return q, usage(printable(args[0])+" has a line and no column; a place is <PATH>:<LINE>:<COLUMN>", "nyte", "code", "fix", "--help")
			}
			path, err := s.inside(args[0])
			if path != "." {
				q.params["path"] = path
			}
			return q, err
		})
	cmd.Flags().StringVar(&code, "code", "", "fix the finding with `<CODE>`, or that source, where several are at the place")
	chosen.options(cmd)
	return cmd
}

// sweepCommand is a command that has language servers make one kind of edit
// in each of the files given, or in every file of the folder.
func (e *env) sweepCommand(name, short, long, example string) *cobra.Command {
	return e.editAction(name+" [<PATH>...]", short,
		long+"\n\nEach <PATH> is a file or a folder, and every file of the whole folder is\ntaken when there are none. The edits for all the files are one edit. The\nlast line counts the files left as they are.\n\n"+editHelp,
		example,
		func(cmd *cobra.Command, args []string) error {
			if slices.Contains(args, "") {
				return usageFor(cmd, cmd.CommandPath()+" takes paths, and one of those given is empty")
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
			return codeQuestion{method: "code." + name, params: map[string]any{"paths": paths}}, nil
		})
}

func (e *env) implementCommand() *cobra.Command {
	var (
		named     string
		arguments []string
		chosen    chosenAction
	)
	cmd := e.editAction("implement <SYMBOL>", "Give a type the methods an interface has and it lacks",
		"The type at <SYMBOL> gets a method for each one the interface has and it\nlacks, with a body that panics or throws. gopls asks which interface:\n--interface names it, in full as gopls writes one, such as io.Reader or\nexample.com/shapes.Shape, or short when only one interface gopls knows has\nthe name. Several are listed and none is taken. --type-argument gives the\ntype for a type parameter of a generic interface, once for each, in order.\n\nThe TypeScript servers do it for a class that says it implements an\ninterface and lacks a member: they take the interface from the class, and\nrefuse --interface.\n\n"+symbolHelp+"\n\n"+editHelp,
		"  Implement an interface of the type's own package:\n    nyte code implement shapes.go:Circle --interface Shape\n\n  Implement one of another package, named in full:\n    nyte code implement shapes.go:Circle --interface io.Reader --plan",
		one("a symbol"),
		func(s codeScope, args []string) (codeQuestion, error) {
			params, err := s.address(args[0])
			if err != nil {
				return codeQuestion{}, err
			}
			params["interface"], params["kind"], params["title"] = named, chosen.kind, chosen.title
			if len(arguments) > 0 {
				params["type_arguments"] = arguments
			}
			return codeQuestion{method: "code.implement", params: params, asked: args[0]}, nil
		})
	cmd.Flags().StringVar(&named, "interface", "", "the `<INTERFACE>` to implement, in full, or short when one has the name")
	cmd.Flags().StringArrayVar(&arguments, "type-argument", nil, "the `<TYPE>` for a type parameter of the interface; repeat in order")
	cmd.Flag("type-argument").Annotations = map[string][]string{answersInput: {"type_arguments"}}
	chosen.options(cmd)
	return cmd
}

func (e *env) generateCommand() *cobra.Command {
	var chosen chosenAction
	cmd := e.editAction("generate <WHAT> <SYMBOL>", "Have the language server write a test, or a literal's fields",
		"<WHAT> is what the language server can derive at <SYMBOL>. gopls has two:\ntest writes a table test for the function, with the cases left to add, into\nits package's test file, which is made when there is none, and fill writes\nevery field a struct literal leaves out, with its zero value, for the\nliteral whose type's name is written at the place. Another <WHAT> answers\nunavailable with the ones the language server has, and the TypeScript\nservers have none.\n\ngopls writes a test whether or not one of that name is there, and two of\none name do not build: the last line says so, and --plan shows the test.\n\n"+symbolHelp+"\n\n"+editHelp,
		"  Write a test for a function:\n    nyte code generate test shapes.go:circleArea\n\n  Fill in the fields of the struct literal at a place:\n    nyte code generate fill shapes.go:40:9",
		func(cmd *cobra.Command, args []string) error {
			if len(args) == 2 && args[0] != "" && args[1] != "" {
				return nil
			}
			return usageFor(cmd, cmd.CommandPath()+" takes what to generate, such as test or fill, and a symbol")
		},
		func(s codeScope, args []string) (codeQuestion, error) {
			params, err := s.address(args[1])
			if err != nil {
				return codeQuestion{}, err
			}
			params["what"], params["kind"], params["title"] = args[0], chosen.kind, chosen.title
			return codeQuestion{method: "code.generate", params: params, asked: args[1]}, nil
		})
	chosen.options(cmd)
	return cmd
}
