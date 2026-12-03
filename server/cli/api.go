package cli

import (
	"context"
	"encoding/json/jsontext"
	"errors"
	"fmt"
	"io"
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
			Use:     "describe <METHOD>",
			Short:   "Print one method's description and its params and result schemas",
			Args:    exactlyOne,
			Example: "  See what chats.send takes:\n    nyte api describe chats.send",
			RunE:    func(_ *cobra.Command, args []string) error { return e.apiDescribe(args[0]) },
		},
		&cobra.Command{
			Use:     "call <METHOD> [<JSON> | -]",
			Short:   "Call a method as the owner and print its result",
			Long:    "A method that sends events, such as chats.watch, prints each event as one JSON document and keeps going until you press Ctrl+C.",
			Args:    oneOrTwo,
			Example: "  Read a chat:\n    nyte api call chats.get '{\"chat\":\"<CHAT_ID>\"}'\n\n  Read the params from stdin:\n    nyte api call chats.send - < params.json\n\n  Follow a chat:\n    nyte api call chats.watch '{\"chat\":\"<CHAT_ID>\"}'",
			RunE:    func(_ *cobra.Command, args []string) error { return e.apiCall(args) },
		},
	)
}

func (e *env) apiList() error {
	dir, err := serverDir(e.home)
	if err != nil {
		return err
	}

	found, err := fetchManifest(context.Background(), dir)
	if err != nil {
		return err
	}

	if e.json {
		listed := make([]map[string]any, len(found.Methods))

		for i, method := range found.Methods {
			listed[i] = map[string]any{"name": method.Name, "callers": method.Callers, "description": method.Description}
		}

		return e.printJSON(listed)
	}

	if !isTerminal(e.stdout) {
		if _, err := fmt.Fprintln(e.stdout, "Method\tCallers\tDescription"); err != nil {
			return err
		}

		for _, method := range found.Methods {
			if _, err := fmt.Fprintln(e.stdout, method.Name+"\t"+strings.Join(method.Callers, ", ")+"\t"+method.Description); err != nil {
				return err
			}
		}

		return nil
	}

	table := tabwriter.NewWriter(e.stdout, 0, 0, 2, ' ', 0)

	_, _ = fmt.Fprintln(table, "  Method\tCallers\tDescription")

	for _, method := range found.Methods {
		_, _ = fmt.Fprintln(table, "  "+method.Name+"\t"+strings.Join(method.Callers, ", ")+"\t"+method.Description)
	}

	return table.Flush()
}

func (e *env) apiDescribe(name string) error {
	dir, err := serverDir(e.home)
	if err != nil {
		return err
	}

	found, err := fetchManifest(context.Background(), dir)
	if err != nil {
		return err
	}

	at := slices.IndexFunc(found.Methods, func(method described) bool { return method.Name == name })
	if at < 0 {
		return &failure{
			reason:   "not_found",
			exit:     exitFailed,
			headline: fmt.Sprintf("Can't describe %s: the server has no such method", name),
			next:     []step{{label: "See every method", argv: []string{"nyte", "api", "list"}}},
		}
	}

	return e.printJSON(found.Methods[at])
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

	dir, err := serverDir(e.home)
	if err != nil {
		return err
	}

	ctx, release := signal.NotifyContext(context.Background(), os.Interrupt)
	defer release()

	result, refused, err := call(ctx, dir, method, params, func(event jsontext.Value) error { return e.printJSON(event) })

	switch {
	case ctx.Err() != nil:
		return &failure{reason: "canceled", exit: exitCanceled, headline: "Stopped waiting."}
	case errors.Is(err, errSilent):
		return &failure{
			reason:   "unknown_outcome",
			exit:     exitFailed,
			headline: fmt.Sprintf("Couldn't confirm %s finished: the server sent nothing for %d s", method, int(answerWithin.Seconds())),
			next:     []step{{label: "Check it", argv: []string{"nyte", "server", "status"}}},
		}
	case err != nil:
		return err
	case refused != nil:
		return refusal(method, refused)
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

func exactlyOne(cmd *cobra.Command, args []string) error {
	if len(args) == 1 {
		return nil
	}

	return usage(cmd.CommandPath()+" takes one method name", append(strings.Fields(cmd.CommandPath()), "--help")...)
}

func oneOrTwo(cmd *cobra.Command, args []string) error {
	if len(args) == 1 || len(args) == 2 {
		return nil
	}

	return usage(cmd.CommandPath()+" takes a method name and optional JSON params", append(strings.Fields(cmd.CommandPath()), "--help")...)
}
