// Package cli is the nyte command: the server itself, the commands that start
// and stop it, and the ones that call its API.
package cli

import (
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/spf13/cobra"
	"golang.org/x/term"
)

const (
	exitFailed   = 1
	exitUsage    = 2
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
	exit     int
	headline string
	rows     []row
	next     []step
}

func (f *failure) Error() string {
	return f.headline
}

type env struct {
	version string
	stdin   io.Reader
	stdout  *os.File
	stderr  *os.File
	home    string
	json    bool
}

func Main(version string, args []string, stdin io.Reader, stdout, stderr *os.File) int {
	e := &env{version: version, stdin: stdin, stdout: stdout, stderr: stderr}
	root := newRoot(e)

	root.SetArgs(args)
	root.SetIn(stdin)
	root.SetOut(stdout)
	root.SetErr(stderr)

	err := root.Execute()
	if err == nil {
		return 0
	}

	// Bad input always arrives as a failure built by usage. Any other error is
	// something that went wrong while the command worked.
	failed, ok := errors.AsType[*failure](err)
	if !ok {
		failed = &failure{reason: "failed", exit: exitFailed, headline: "nyte failed before it could finish", rows: []row{{"Reason", printable(err.Error())}}}
	}

	if failed.exit == exitCanceled {
		e.note(failed.headline)

		return failed.exit
	}

	e.report(failed)

	return failed.exit
}

func newRoot(e *env) *cobra.Command {
	root := &cobra.Command{
		Use:                "nyte",
		Short:              "Chat with agents on this machine's Nyte server",
		Long:               "With no command, nyte opens the chat in the terminal app, nyte-tui, and passes its options along.",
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

			return openChat(e, args)
		},
	}

	root.SuggestionsMinimumDistance = 2
	root.PersistentFlags().StringVar(&e.home, "home", "", "the Nyte home directory (default $NYTE_HOME, then ~/.nyte)")
	root.SetFlagErrorFunc(func(cmd *cobra.Command, err error) error {
		return usage(err.Error(), append(strings.Fields(cmd.CommandPath()), "--help")...)
	})
	root.SetHelpTemplate(helpTemplate)
	root.SetUsageTemplate(helpTemplate)
	root.CompletionOptions.HiddenDefaultCmd = true

	root.AddCommand(
		serverCommand(e),
		apiCommand(e),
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

	return root
}

func group(use, short string, children ...*cobra.Command) *cobra.Command {
	cmd := &cobra.Command{
		Use:   use,
		Short: short,
		Args: func(cmd *cobra.Command, args []string) error {
			if len(args) == 0 {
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

	return usage(fmt.Sprintf("%s takes no arguments, but got %q", cmd.CommandPath(), args[0]), append(strings.Fields(cmd.CommandPath()), "--help")...)
}

func unknownCommand(cmd *cobra.Command, word string) error {
	failed := usage(fmt.Sprintf("%s has no command %q", cmd.CommandPath(), word), append(strings.Fields(cmd.CommandPath()), "--help")...)

	if suggestions := cmd.SuggestionsFor(word); len(suggestions) > 0 {
		failed.next = append([]step{{label: "Did you mean", argv: append(strings.Fields(cmd.CommandPath()), suggestions[0])}}, failed.next...)
	}

	return failed
}

func usage(headline string, help ...string) *failure {
	return &failure{reason: "usage", exit: exitUsage, headline: headline, next: []step{{label: "See the options", argv: help}}}
}

func serverNotRunning(dir string) *failure {
	return &failure{
		reason:   "server_not_running",
		exit:     exitUsage,
		headline: "Can't reach the Nyte server: it isn't running",
		rows:     []row{{"Home", filepath.Dir(dir)}},
		next:     []step{{label: "Start it", argv: []string{"nyte", "server", "start"}}},
	}
}

func (e *env) report(failed *failure) {
	if e.json {
		next := make([]map[string]any, len(failed.next))

		for i, s := range failed.next {
			next[i] = map[string]any{"command": strings.Join(s.argv, " "), "argv": s.argv, "when": s.label}
		}

		document, err := json.Marshal(map[string]any{"status": "error", "reason": failed.reason, "message": failed.headline, "next": next, "data": map[string]any{}})
		if err == nil {
			_, _ = fmt.Fprintln(e.stderr, string(document))
		}

		return
	}

	var out strings.Builder

	out.WriteString(e.gutter("✗", "Error:", "31") + failed.headline + "\n")

	for _, r := range failed.rows {
		out.WriteString(formatRow(r))
	}

	for _, s := range failed.next {
		out.WriteString(e.next(s))
	}

	_, _ = fmt.Fprint(e.stderr, out.String())
}

func (e *env) warn(warning string, next step, rows ...row) {
	var out strings.Builder

	out.WriteString(e.gutter("!", "Warning:", "33") + warning + "\n")

	for _, r := range rows {
		out.WriteString(formatRow(r))
	}

	_, _ = fmt.Fprint(e.stderr, out.String()+e.next(next))
}

func (e *env) next(s step) string {
	return "\n  " + s.label + ":\n    " + e.paint(strings.Join(s.argv, " "), "36") + "\n"
}

func (e *env) done(receipt string, rows ...row) {
	var out strings.Builder

	out.WriteString(e.gutter("✓", "", "32") + e.paint(receipt, "1") + "\n")

	for _, r := range rows {
		out.WriteString(formatRow(r))
	}

	_, _ = fmt.Fprint(e.stderr, out.String())
}

func (e *env) note(text string) {
	_, _ = fmt.Fprintln(e.stderr, "  "+text)
}

func (e *env) gutter(glyph, plain, color string) string {
	if !e.rich() {
		if plain == "" {
			return "  "
		}

		return plain + " "
	}

	return e.paint(glyph, color) + " "
}

func (e *env) paint(text, code string) string {
	if !e.colored() {
		return text
	}

	return "\x1b[" + code + "m" + text + "\x1b[0m"
}

func (e *env) rich() bool {
	return term.IsTerminal(int(e.stderr.Fd())) && os.Getenv("TERM") != "dumb"
}

func (e *env) colored() bool {
	if _, off := os.LookupEnv("NO_COLOR"); off {
		return false
	}

	if force := os.Getenv("FORCE_COLOR"); force != "" {
		return force != "0" && force != "false"
	}

	return e.rich()
}

func formatRow(r row) string {
	if len(r.label) >= 16 {
		return "  " + r.label + "\n" + strings.Repeat(" ", 18) + r.value + "\n"
	}

	return "  " + r.label + strings.Repeat(" ", 16-len(r.label)) + r.value + "\n"
}

const helpTemplate = `Usage: {{if .HasAvailableSubCommands}}{{.CommandPath}} [<command>]{{else}}{{.UseLine}}{{end}}

{{.Short}}{{if .Long}}

{{.Long}}{{end}}{{if .HasAvailableSubCommands}}

Commands:{{range .Commands}}{{if .IsAvailableCommand}}
  {{rpad .Name .NamePadding}}  {{.Short}}{{end}}{{end}}{{end}}{{if .HasAvailableLocalFlags}}

Options:
{{.LocalFlags.FlagUsages | trimTrailingWhitespaces}}{{end}}{{if .HasAvailableInheritedFlags}}

Global Options:
{{.InheritedFlags.FlagUsages | trimTrailingWhitespaces}}{{end}}{{if .HasExample}}

Examples:
{{.Example}}{{end}}{{if .HasParent}}

See every command:
    nyte --help{{end}}
`
