package cli

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/spf13/cobra"
	"github.com/spf13/pflag"
)

func everyCommand() (*cobra.Command, []*cobra.Command) {
	root := newRoot(&env{})
	var walk func(*cobra.Command) []*cobra.Command
	walk = func(cmd *cobra.Command) []*cobra.Command {
		found := []*cobra.Command{cmd}
		for _, child := range cmd.Commands() {
			found = append(found, walk(child)...)
		}
		return found
	}
	return root, walk(root)
}

var (
	kebabCase = regexp.MustCompile(`^[a-z][a-z0-9]*(-[a-z0-9]+)*$`)
	notOurs   = regexp.MustCompile(`(?i)\b(daemon|kernel|sessions?|flags?)\b`)
)

func TestEveryCommandChecksItsArgumentsAndNamesItsOptionsInKebabCase(t *testing.T) {
	t.Parallel()

	root, all := everyCommand()
	for _, cmd := range all {
		if cmd.Args == nil {
			t.Errorf("%s has no Args, so it takes any arguments; give it noArgs or a func that returns usageFor(cmd, ...)", cmd.CommandPath())
		}
		cmd.LocalFlags().VisitAll(func(option *pflag.Flag) {
			if !kebabCase.MatchString(option.Name) {
				t.Errorf("%s --%s isn't kebab-case", cmd.CommandPath(), option.Name)
			}
		})
		if cmd != root && cmd.PersistentFlags().HasFlags() {
			t.Errorf("%s declares persistent options; declare them with Flags() on each action, as only root's --home is global", cmd.CommandPath())
		}
	}
}

func TestEveryCommandsHelpIsOnStdoutWithinEightyColumnsInOurWords(t *testing.T) {
	t.Parallel()

	_, all := everyCommand()
	for _, cmd := range all {
		args := strings.Fields(cmd.CommandPath())[1:]
		args = append(args, "--help")
		stdout, stderr, code := runMain(t, args...)
		if code != 0 || !strings.HasPrefix(stdout, "Usage: ") || stderr != "" {
			t.Errorf("nyte %s = exit %d, stdout %q, stderr %q; want exit 0 and help on stdout alone", strings.Join(args, " "), code, stdout, stderr)
			continue
		}
		for line := range strings.SplitSeq(stdout, "\n") {
			if utf8.RuneCountInString(line) > 80 {
				t.Errorf("nyte %s prints a line wider than 80 columns: %q", strings.Join(args, " "), line)
			}
			if word := notOurs.FindString(line); word != "" {
				t.Errorf("nyte %s says %q; say the Nyte server, chat or options: %q", strings.Join(args, " "), word, line)
			}
		}
	}
}

func TestAMistypedOptionIsCalledAnOption(t *testing.T) {
	t.Parallel()

	_, stderr, code := runMain(t, "server", "stop", "--bogus")
	if code != 2 || !strings.Contains(stderr, "unknown option: --bogus") || notOurs.MatchString(stderr) {
		t.Errorf("nyte server stop --bogus = exit %d, %q; want exit 2 naming an unknown option", code, stderr)
	}
}

func TestEveryExampleRunsACommandWithArgumentsItTakes(t *testing.T) {
	t.Parallel()

	_, all := everyCommand()
	for _, cmd := range all {
		for line := range strings.SplitSeq(cmd.Example, "\n") {
			line = strings.TrimSpace(line)
			if !strings.HasPrefix(line, "nyte ") {
				continue
			}
			root := newRoot(&env{})
			found, rest, err := root.Find(shellWords(line)[1:])
			if err != nil || found == root {
				t.Errorf("%s example %q names no command: %v", cmd.CommandPath(), line, err)
				continue
			}
			if err := found.ParseFlags(rest); err != nil {
				t.Errorf("%s example %q: %v", cmd.CommandPath(), line, err)
				continue
			}
			if err := found.ValidateArgs(found.Flags().Args()); err != nil {
				t.Errorf("%s example %q: %v", cmd.CommandPath(), line, err)
			}
		}
	}
}

func TestEveryFailureExitsByItsReason(t *testing.T) {
	t.Parallel()

	sources, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	files := token.NewFileSet()
	for _, source := range sources {
		if strings.HasSuffix(source, "_test.go") {
			continue
		}
		parsed, err := parser.ParseFile(files, source, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		ast.Inspect(parsed, func(node ast.Node) bool {
			literal, isLiteral := node.(*ast.CompositeLit)
			if !isLiteral {
				return true
			}
			if typ, named := literal.Type.(*ast.Ident); !named || typ.Name != "failure" {
				return true
			}
			fields := map[string]ast.Expr{}
			for _, element := range literal.Elts {
				if field, keyed := element.(*ast.KeyValueExpr); keyed {
					if key, named := field.Key.(*ast.Ident); named {
						fields[key.Name] = field.Value
					}
				}
			}
			at := files.Position(literal.Pos())
			exit, set := fields["exit"].(*ast.Ident)
			if !set {
				t.Errorf("%s: a failure without exit makes nyte exit 0", at)
				return true
			}
			var reason string
			switch given := fields["reason"].(type) {
			case *ast.BasicLit:
				reason, _ = strconv.Unquote(given.Value)
			case *ast.Ident:
				if given.Name == "reasonNotRunning" {
					reason = reasonNotRunning
				}
			}
			want := "exitFailed"
			switch reason {
			case "":
				return true
			case "usage", "missing_input", reasonNotRunning:
				want = "exitUsage"
			case "canceled":
				want = "exitCanceled"
			}
			if exit.Name != want {
				t.Errorf("%s: reason %q exits with %s, want %s", at, reason, exit.Name, want)
			}
			return true
		})
	}
}

func runMain(t *testing.T, args ...string) (stdout, stderr string, code int) {
	t.Helper()

	dir := t.TempDir()
	out, err := os.Create(filepath.Join(dir, "stdout"))
	if err != nil {
		t.Fatal(err)
	}
	errOut, err := os.Create(filepath.Join(dir, "stderr"))
	if err != nil {
		t.Fatal(err)
	}
	code = Main("test", args, strings.NewReader(""), out, errOut)
	_ = out.Close()
	_ = errOut.Close()

	printed, err := os.ReadFile(out.Name())
	if err != nil {
		t.Fatal(err)
	}
	told, err := os.ReadFile(errOut.Name())
	if err != nil {
		t.Fatal(err)
	}
	return string(printed), string(told), code
}

// shellWords splits an example as sh would, as far as examples go: quotes
// group words, and a word that starts with <, > or | ends the command.
func shellWords(line string) []string {
	var (
		words []string
		word  strings.Builder
		open  bool
		quote rune
	)
	for _, r := range line {
		switch {
		case quote != 0 && r == quote:
			quote = 0
		case quote != 0:
			word.WriteRune(r)
		case r == '\'' || r == '"':
			quote, open = r, true
		case r == ' ':
			if open {
				words = append(words, word.String())
				word.Reset()
				open = false
			}
		case !open && strings.ContainsRune("<>|", r):
			return words
		default:
			word.WriteRune(r)
			open = true
		}
	}
	if open {
		words = append(words, word.String())
	}
	return words
}
