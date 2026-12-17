package cli

import (
	"context"
	"encoding/json/jsontext"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"os/signal"
	"slices"
	"strings"
	"text/tabwriter"

	"github.com/spf13/cobra"

	"github.com/interfaces-lab/nyte/server/api"
)

func apiCommand(e *env) *cobra.Command {
	list := &cobra.Command{
		Use:   "list",
		Short: "List the running server's API methods, each in a sentence",
		Args:  noArgs,
		RunE:  func(*cobra.Command, []string) error { return e.apiList() },
	}
	list.Flags().BoolVar(&e.json, "json", false, "print the methods as JSON")

	callCmd := &cobra.Command{
		Use:   "call <METHOD> [<JSON> | -]",
		Short: "Call a method as the owner and print its result",
		Long:  "A method that sends events, such as turns.watch, prints each event as one JSON\ndocument and keeps going until you press Ctrl+C. With --first it prints the\nfirst event and stops, which reads a watch once.",
		Args: func(cmd *cobra.Command, args []string) error {
			if len(args) == 1 || len(args) == 2 {
				return nil
			}
			return usageFor(cmd, cmd.CommandPath()+" takes a method name and optional JSON params")
		},
		Example: "  Read a chat:\n    nyte api call chats.read '{\"chat\":\"<CHAT_ID>\"}'\n\n  Read the params from stdin:\n    nyte api call chats.send - < params.json\n\n  Follow a chat:\n    nyte api call turns.watch '{\"chat\":\"<CHAT_ID>\"}'\n\n  List the terminals once:\n    nyte api call terminals.watch --first",
		RunE:    func(_ *cobra.Command, args []string) error { return e.apiCall(args) },
	}
	callCmd.Flags().BoolVar(&e.first, "first", false, "print the first event of a method that sends events, and stop")

	return group("api", "Call the running server's API directly",
		list,
		&cobra.Command{
			Use:   "describe <METHOD>",
			Short: "Print a method's description and its params and result schemas",
			Long:  "The schemas come with the types they name.",
			Args: func(cmd *cobra.Command, args []string) error {
				if len(args) == 1 {
					return nil
				}
				return usageFor(cmd, cmd.CommandPath()+" takes one method name")
			},
			Example: "  See what chats.send takes:\n    nyte api describe chats.send",
			RunE:    func(_ *cobra.Command, args []string) error { return e.apiDescribe(args[0]) },
		},
		callCmd,
	)
}

// errPrinted ends a call once --first has printed its event.
var errPrinted = errors.New("printed the first event")

func (e *env) apiList() error {
	p, err := e.paths()
	if err != nil {
		return err
	}
	var found struct {
		Methods map[string]struct {
			Callers     []string `json:"callers"`
			Description string   `json:"description"`
		} `json:"properties"`
	}
	if err := fetchHelp(context.Background(), p, "", &found); err != nil {
		return err
	}

	names := slices.Sorted(maps.Keys(found.Methods))
	if e.json {
		type listed struct {
			Name        string   `json:"name"`
			Callers     []string `json:"callers"`
			Description string   `json:"description"`
		}
		methods := make([]listed, len(names))
		for i, name := range names {
			m := found.Methods[name]
			methods[i] = listed{name, m.Callers, m.Description}
		}
		return e.printJSON(methods)
	}

	var (
		w      io.Writer = e.stdout
		prefix string
		table  *tabwriter.Writer
	)
	if isTerminal(e.stdout) {
		table = tabwriter.NewWriter(e.stdout, 0, 0, 2, ' ', 0)
		w, prefix = table, "  "
	}
	if _, err := fmt.Fprintln(w, prefix+"Method\tCallers\tDescription"); err != nil {
		return err
	}
	for _, name := range names {
		m := found.Methods[name]
		summary := m.Description
		if first, _, more := strings.Cut(summary, ". "); more {
			summary = first + "."
		}
		if _, err := fmt.Fprintln(w, prefix+name+"\t"+strings.Join(m.Callers, ", ")+"\t"+summary); err != nil {
			return err
		}
	}
	if table != nil {
		return table.Flush()
	}
	return nil
}

func (e *env) apiDescribe(name string) error {
	p, err := e.paths()
	if err != nil {
		return err
	}
	var described jsontext.Value
	err = fetchHelp(context.Background(), p, name, &described)
	if errors.Is(err, errNoSuchMethod) {
		return &failure{
			reason:   "not_found",
			exit:     exitFailed,
			headline: fmt.Sprintf("Can't describe %s: the server has no such method", name),
			next:     []step{{label: "See every method", argv: []string{"nyte", "api", "list"}}},
		}
	}
	if err != nil {
		return err
	}
	return e.printJSON(described)
}

func (e *env) apiCall(args []string) error {
	method := args[0]
	params := jsontext.Value("{}")
	if len(args) == 2 {
		if args[1] == "-" {
			raw, err := io.ReadAll(e.stdin)
			if err != nil {
				return err
			}
			params = jsontext.Value(raw)
		} else {
			params = jsontext.Value(args[1])
		}
		if !params.IsValid() {
			return usage("The params for "+method+" aren't valid JSON", "nyte", "api", "describe", method)
		}
	}

	p, err := e.paths()
	if err != nil {
		return err
	}
	ctx, release := signal.NotifyContext(context.Background(), os.Interrupt)
	defer release()

	result, err := call(ctx, p, method, params, answerWithin, func(event jsontext.Value) error {
		if err := e.printJSON(event); err != nil || !e.first {
			return err
		}
		return errPrinted
	})
	if ctx.Err() != nil {
		return &failure{reason: "canceled", exit: exitCanceled, headline: "Stopped waiting."}
	}
	if errors.Is(err, errPrinted) {
		return nil
	}
	if err != nil {
		return err
	}
	return e.printJSON(result)
}

func refusal(method string, refused *api.Error) *failure {
	failed := &failure{
		reason:   string(refused.Code),
		exit:     exitFailed,
		headline: "The Nyte server refused " + method,
		rows:     []row{{"Server reported", printable(refused.Message)}},
	}
	switch refused.Code {
	case api.CodeBadRequest:
		failed.exit = exitUsage
		failed.next = []step{{label: "See what " + method + " takes", argv: []string{"nyte", "api", "describe", method}}}
	case api.CodeNotFound:
		if strings.HasPrefix(refused.Message, "unknown method") {
			failed.next = []step{{label: "See every method", argv: []string{"nyte", "api", "list"}}}
		}
	}
	return failed
}
