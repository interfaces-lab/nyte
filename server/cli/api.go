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
		Short: "List the running server's API methods",
		Args:  noArgs,
		RunE:  func(*cobra.Command, []string) error { return e.apiList() },
	}

	list.Flags().BoolVar(&e.json, "json", false, "print the methods as JSON")

	return group("api", "Call the running server's API directly",
		list,
		&cobra.Command{
			Use:   "describe <METHOD>",
			Short: "Print one method's description, its params and result schemas, and the types they name",
			Args: func(cmd *cobra.Command, args []string) error {
				if len(args) == 1 {
					return nil
				}

				return usage(cmd.CommandPath()+" takes one method name", append(strings.Fields(cmd.CommandPath()), "--help")...)
			},
			Example: "  See what chats.send takes:\n    nyte api describe chats.send",
			RunE:    func(_ *cobra.Command, args []string) error { return e.apiDescribe(args[0]) },
		},
		&cobra.Command{
			Use:   "call <METHOD> [<JSON> | -]",
			Short: "Call a method as the owner and print its result",
			Long:  "A method that sends events, such as chats.watch, prints each event as one JSON document and keeps going until you press Ctrl+C.",
			Args: func(cmd *cobra.Command, args []string) error {
				if len(args) == 1 || len(args) == 2 {
					return nil
				}

				return usage(cmd.CommandPath()+" takes a method name and optional JSON params", append(strings.Fields(cmd.CommandPath()), "--help")...)
			},
			Example: "  Read a chat:\n    nyte api call chats.read '{\"chat\":\"<CHAT_ID>\"}'\n\n  Read the params from stdin:\n    nyte api call chats.send - < params.json\n\n  Follow a chat:\n    nyte api call chats.watch '{\"chat\":\"<CHAT_ID>\"}'",
			RunE:    func(_ *cobra.Command, args []string) error { return e.apiCall(args) },
		},
	)
}

func (e *env) apiList() error {
	p, err := e.paths()
	if err != nil {
		return err
	}

	// The manifest is a JSON Schema whose properties are the methods.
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
			methods[i] = listed{name, found.Methods[name].Callers, found.Methods[name].Description}
		}

		return e.printJSON(methods)
	}

	if !isTerminal(e.stdout) {
		if _, err := fmt.Fprintln(e.stdout, "Method\tCallers\tDescription"); err != nil {
			return err
		}

		for _, name := range names {
			if _, err := fmt.Fprintln(e.stdout, name+"\t"+strings.Join(found.Methods[name].Callers, ", ")+"\t"+found.Methods[name].Description); err != nil {
				return err
			}
		}

		return nil
	}

	table := tabwriter.NewWriter(e.stdout, 0, 0, 2, ' ', 0)

	_, _ = fmt.Fprintln(table, "  Method\tCallers\tDescription")

	for _, name := range names {
		_, _ = fmt.Fprintln(table, "  "+name+"\t"+strings.Join(found.Methods[name].Callers, ", ")+"\t"+found.Methods[name].Description)
	}

	return table.Flush()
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
		raw := []byte(args[1])

		if args[1] == "-" {
			read, err := io.ReadAll(e.stdin)
			if err != nil {
				return err
			}

			raw = read
		}

		params = jsontext.Value(raw)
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

	result, err := call(ctx, p, method, params, answerWithin, func(event jsontext.Value) error { return e.printJSON(event) })
	if ctx.Err() != nil {
		return &failure{reason: "canceled", exit: exitCanceled, headline: "Stopped waiting."}
	}

	if refused, ok := errors.AsType[*api.Error](err); ok {
		return refusal(method, refused)
	}

	if err != nil {
		return err
	}

	return e.printJSON(result)
}

// refusal reports an error the API answered with. The server's own words go
// in a row, never in the headline, and only a call the server found malformed
// is pointed at the method's description.
func refusal(method string, refused *api.Error) *failure {
	failed := &failure{
		reason:   string(refused.Code),
		exit:     exitFailed,
		headline: "The Nyte server refused " + method,
		rows:     []row{{"Server reported", printable(refused.Message)}},
	}

	switch {
	case refused.Code == api.CodeBadRequest:
		failed.exit = exitUsage
		failed.next = []step{{label: "See what " + method + " takes", argv: []string{"nyte", "api", "describe", method}}}
	case refused.Code == api.CodeNotFound && strings.HasPrefix(refused.Message, "unknown method"):
		failed.next = []step{{label: "See every method", argv: []string{"nyte", "api", "list"}}}
	}

	return failed
}
