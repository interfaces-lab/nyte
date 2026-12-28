package cli

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"syscall"

	"github.com/spf13/cobra"
	"golang.org/x/term"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/procinfo"
	"github.com/interfaces-lab/nyte/server/modules/terminals"
)

const (
	exitFailed   = 1
	exitUsage    = 2
	exitKept     = 3
	exitLost     = 4
	exitCanceled = 130
)

type row struct {
	label string
	value string
}

type step struct {
	label string
	argv  []string
}

type failure struct {
	reason   string
	headline string
	rows     []row
	next     []step
	// refused is the server's error, when the failure is a call it refused.
	refused *api.Error
	// several says it refused a name because more than one symbol has it.
	several bool
	// data is what --json reports beside the headline, an object.
	data map[string]any
}

func (f *failure) Error() string { return f.headline }

func (f *failure) exit() int {
	switch f.reason {
	case "usage", "missing_input", reasonNotRunning, string(api.CodeBadRequest):
		return exitUsage
	case reasonKept:
		return exitKept
	case reasonLost:
		return exitLost
	}
	return exitFailed
}

type stopped string

func (s stopped) Error() string { return string(s) }

// unfinished ends a command that printed an answer which says it is not a
// complete one. Nothing more is printed, and the command exits with the code.
type unfinished int

func (u unfinished) Error() string { return "the answer printed is not complete" }

type env struct {
	version string
	stdin   io.Reader
	stdout  *os.File
	stderr  *os.File
	home    string
	json    bool
	first   bool
}

func Main(version string, args []string, stdin io.Reader, stdout, stderr *os.File) int {
	e := &env{version: version, stdin: stdin, stdout: stdout, stderr: stderr}

	if resumed, err := terminals.Resumed(args); resumed {
		e.report(&failure{reason: "failed", headline: "Couldn't resume the program", rows: []row{{"Reason", printable(err.Error())}}})

		return exitFailed
	}
	handOver(args)
	root := newRoot(e)
	root.SetArgs(args)
	root.SetIn(stdin)
	root.SetOut(stdout)
	root.SetErr(stderr)

	err := root.Execute()
	if err == nil {
		return 0
	}
	if note, ok := errors.AsType[stopped](err); ok {
		e.note(string(note))
		return exitCanceled
	}
	if code, ok := errors.AsType[unfinished](err); ok {
		return int(code)
	}
	failed, ok := errors.AsType[*failure](err)
	if !ok {
		failed = &failure{
			reason:   "failed",
			headline: "nyte failed before it could finish",
			rows:     []row{{"Reason", printable(err.Error())}},
		}
	}
	e.report(failed)
	return failed.exit()
}

func newRoot(e *env) *cobra.Command {
	root := &cobra.Command{
		Use:   "nyte",
		Short: "Chat with agents on this machine's Nyte server",
		Long: "With no command, nyte opens the chat in the terminal app, nyte-tui, and\n" +
			"passes its options along.\n\n" +
			"A command for a server on another build than this nyte is run by that\n" +
			"server's own nyte. nyte server and nyte version are always this nyte's own.",
		Args:               cobra.ArbitraryArgs,
		DisableFlagParsing: true,
		SilenceErrors:      true,
		SilenceUsage:       true,
		RunE: func(cmd *cobra.Command, args []string) error {
			if len(args) > 0 && (args[0] == "-h" || args[0] == "--help") {
				return cmd.Help()
			}
			if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
				return unknownCommand(cmd, args[0])
			}
			return openChat(args)
		},
	}

	root.SuggestionsMinimumDistance = 2
	root.PersistentFlags().StringVar(&e.home, "home", "", "the Nyte home directory (default $NYTE_HOME, then ~/.nyte)")
	root.SetFlagErrorFunc(func(cmd *cobra.Command, err error) error {
		return usageFor(cmd, strings.ReplaceAll(err.Error(), "flag", "option"))
	})
	root.SetHelpTemplate(helpTemplate)
	root.SetUsageTemplate(helpTemplate)
	root.CompletionOptions.HiddenDefaultCmd = true
	root.SetHelpCommand(&cobra.Command{
		Use:   "help [<command>...]",
		Short: "Help about any command",
		Args:  cobra.ArbitraryArgs,
		RunE: func(_ *cobra.Command, args []string) error {
			if len(args) == 0 {
				return root.Help()
			}
			cmd, rest, err := root.Find(args)
			if err != nil || len(rest) > 0 {
				word := args[0]
				if len(rest) > 0 {
					word = rest[0]
				}
				return unknownCommand(cmd, word)
			}
			return cmd.Help()
		},
	})

	root.AddCommand(
		serverCommand(e),
		apiCommand(e),
		codeCommand(e),
		testCommand(e),
		profileCommand(e),
		debugCommand(e),
		forwardCommand(e),
		terminalCommand(e),
		&cobra.Command{
			Use:   "version",
			Short: "Print the version",
			Args:  noArgs,
			RunE: func(*cobra.Command, []string) error {
				_, err := fmt.Fprintln(e.stdout, e.version)
				return err
			},
		},
	)

	root.InitDefaultHelpCmd()
	for todo := []*cobra.Command{root}; len(todo) > 0; {
		cmd := todo[len(todo)-1]
		todo = append(todo[:len(todo)-1], cmd.Commands()...)
		cmd.DisableFlagsInUseLine = true
	}
	return root
}

func openChat(args []string) error {
	var app, beside string
	environ := os.Environ()
	if self, err := procinfo.Executable(); err == nil {
		environ = slices.DeleteFunc(environ, func(entry string) bool {
			return strings.HasPrefix(entry, "NYTE_EXECUTABLE=")
		})
		environ = append(environ, "NYTE_EXECUTABLE="+self)
		beside = filepath.Dir(self)
		if candidate := filepath.Join(beside, "nyte-tui"); isExecutableFile(candidate) {
			app = candidate
		}
	}
	if app == "" {
		app, _ = exec.LookPath("nyte-tui")
	}
	if app == "" {
		return &failure{
			reason:   "chat_app_missing",
			headline: "Can't open the chat: the terminal app, nyte-tui, isn't installed",
			rows:     []row{{"Looked in", beside}, {"And on", "PATH"}},
			next:     []step{{label: "Use the server's API instead", argv: []string{"nyte", "api", "list"}}},
		}
	}
	return syscall.Exec(app, append([]string{"nyte-tui"}, args...), environ)
}

func group(use, short string, children ...*cobra.Command) *cobra.Command {
	cmd := &cobra.Command{
		Use:   use,
		Short: short,
		Args: func(cmd *cobra.Command, args []string) error {
			if len(args) == 0 || (len(args) == 1 && args[0] == "help") {
				return nil
			}
			return unknownCommand(cmd, args[0])
		},
		RunE: func(cmd *cobra.Command, _ []string) error { return cmd.Help() },
	}
	cmd.SuggestionsMinimumDistance = 2
	cmd.AddCommand(children...)
	return cmd
}

func noArgs(cmd *cobra.Command, args []string) error {
	if len(args) == 0 {
		return nil
	}
	return usageFor(cmd, fmt.Sprintf("%s takes no arguments, but got %q", cmd.CommandPath(), args[0]))
}

func unknownCommand(cmd *cobra.Command, word string) error {
	failed := usageFor(cmd, fmt.Sprintf("%s has no command %q", cmd.CommandPath(), word))
	if suggestions := cmd.SuggestionsFor(word); len(suggestions) > 0 {
		failed.next = slices.Insert(failed.next, 0, step{label: "Did you mean", argv: append(strings.Fields(cmd.CommandPath()), suggestions[0])})
	}
	return failed
}

func usageFor(cmd *cobra.Command, headline string) *failure {
	return usage(headline, append(strings.Fields(cmd.CommandPath()), "--help")...)
}

func usage(headline string, help ...string) *failure {
	return &failure{reason: "usage", headline: headline, next: []step{{label: "See the options", argv: help}}}
}

func (e *env) report(failed *failure) {
	if !e.json {
		e.emit(e.gutter("✗", "Error:", "31")+failed.headline, failed.rows, failed.next...)
		return
	}

	type nextStep struct {
		Command string   `json:"command"`
		Argv    []string `json:"argv"`
		When    string   `json:"when"`
	}
	steps := make([]nextStep, len(failed.next))
	for i, s := range failed.next {
		steps[i] = nextStep{Command: strings.Join(s.argv, " "), Argv: s.argv, When: s.label}
	}

	status := "error"
	if failed.reason == "missing_input" || failed.reason == reasonNotRunning || failed.reason == "auth" {
		status = "action_required"
	}
	data := failed.data
	if data == nil {
		data = map[string]any{}
	}
	doc, err := json.Marshal(struct {
		Status  string         `json:"status"`
		Reason  string         `json:"reason"`
		Message string         `json:"message"`
		Next    []nextStep     `json:"next"`
		Data    map[string]any `json:"data"`
	}{status, failed.reason, failed.headline, steps, data})
	if err == nil {
		_, _ = fmt.Fprintln(e.stderr, string(doc))
	}
}

func (e *env) emit(header string, rows []row, next ...step) {
	var out strings.Builder
	out.WriteString(header)
	out.WriteByte('\n')
	for _, r := range rows {
		out.WriteString(formatRow(r))
	}
	for _, s := range next {
		out.WriteString(e.next(s))
	}
	_, _ = fmt.Fprint(e.stderr, out.String())
}

func (e *env) warn(warning string, next step, rows ...row) {
	e.emit(e.gutter("!", "Warning:", "33")+warning, rows, next)
}

func (e *env) done(receipt string, rows ...row) {
	e.emit(e.gutter("✓", "", "32")+e.paint(receipt, "1"), rows)
}

func (e *env) next(s step) string {
	return "\n  " + s.label + ":\n    " + e.paint(strings.Join(s.argv, " "), "36") + "\n"
}

func (e *env) note(text string) { _, _ = fmt.Fprintln(e.stderr, "  "+text) }

func (e *env) printJSON(value any) error {
	var opts []json.Options
	if isTerminal(e.stdout) {
		opts = []json.Options{jsontext.WithIndent("  ")}
	}
	if err := json.MarshalWrite(e.stdout, value, opts...); err != nil {
		return err
	}
	_, err := fmt.Fprintln(e.stdout)
	return err
}

func (e *env) gutter(glyph, plain, color string) string {
	if e.rich() {
		return e.paint(glyph, color) + " "
	}
	if plain == "" {
		return "  "
	}
	return plain + " "
}

func (e *env) paint(text, code string) string {
	return e.paintOn(e.stderr, text, code)
}

func (e *env) paintOn(out *os.File, text, code string) string {
	if !e.coloredOn(out) {
		return text
	}
	return "\x1b[" + code + "m" + text + "\x1b[0m"
}

func (e *env) rich() bool { return isTerminal(e.stderr) && os.Getenv("TERM") != "dumb" }

func (e *env) coloredOn(out *os.File) bool {
	if _, off := os.LookupEnv("NO_COLOR"); off {
		return false
	}
	if force := os.Getenv("FORCE_COLOR"); force != "" {
		return force != "0" && force != "false"
	}
	return isTerminal(out) && os.Getenv("TERM") != "dumb"
}

func formatRow(r row) string {
	if len(r.label) >= 16 {
		return "  " + r.label + "\n                  " + r.value + "\n"
	}
	return fmt.Sprintf("  %-16s%s\n", r.label, r.value)
}

const helpTemplate = `Usage: {{if .HasAvailableSubCommands}}{{.CommandPath}} [<command>]{{else}}{{.UseLine}}{{if .HasAvailableFlags}} [options]{{end}}{{end}}

{{.Short}}{{if .Long}}

{{.Long}}{{end}}{{if .HasAvailableSubCommands}}

Commands:{{range .Commands}}{{if .IsAvailableCommand}}
  {{rpad .Name .NamePadding}}  {{.Short}}{{end}}{{end}}{{end}}{{if .HasAvailableLocalFlags}}

Options:
{{.LocalFlags.FlagUsagesWrapped 80 | trimTrailingWhitespaces}}{{end}}{{if .HasAvailableInheritedFlags}}

Global Options:
{{.InheritedFlags.FlagUsagesWrapped 80 | trimTrailingWhitespaces}}{{end}}{{if .HasExample}}

Examples:
{{.Example}}{{end}}{{if .HasParent}}

See every command:
    nyte --help{{end}}
`

func printable(text string) string {
	var out strings.Builder
	for _, r := range text {
		if r < 0x20 || r == 0x7f {
			_, _ = fmt.Fprintf(&out, `\x%02x`, r)
		} else {
			out.WriteRune(r)
		}
	}
	return out.String()
}

func isTerminal(file *os.File) bool { return term.IsTerminal(int(file.Fd())) }
