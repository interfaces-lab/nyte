// Package broker runs the tools the server offers to engines.
//
// A tool call is saved in the chat before the broker will run it, and its
// result is saved when it ends, so the chat always shows what was asked for
// and what came of it. The broker ends a tool's processes as soon as its run
// is told to end, and chats holds the run as stopping until the result is in.
package broker

import (
	"context"
	"encoding/json/v2"
	"fmt"
	"slices"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/id"
)

// Tool is what an engine tells the model about a tool: its name, what it does,
// and the JSON Schema of the input it takes.
type Tool struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Input       api.JSONObject `json:"input"`
}

type tool struct {
	Tool

	accepts *jsonschema.Resolved
	run     func(ctx context.Context, input api.JSONObject) (string, chats.Outcome)
}

type Broker struct {
	chats *chats.Chats
	tools []tool
}

type listResult struct {
	api.Object

	Tools []Tool `json:"tools"`
}

type callParams struct {
	api.Object

	Run  id.Run `json:"run"`
	Call string `json:"call"`
}

type callResult struct {
	api.Object

	Entry chats.Entry `json:"entry"`
}

func New(conversations *chats.Chats) (*Broker, error) {
	shell, err := define("shell", "Run a command line with /bin/sh and return what it printed, stdout and stderr together, keeping the last 64 KB. A command that exits with anything but 0 is an error. Processes it leaves in the background end when it returns.", runShell)
	if err != nil {
		return nil, err
	}

	return &Broker{chats: conversations, tools: []tool{shell}}, nil
}

func (b *Broker) Methods() []api.Method {
	return []api.Method{
		api.Define("tools.list", "List the tools the server runs, each with a description and the JSON Schema of its input, to offer them to the model.", b.list),
		api.Define("tools.call", "Run one of the run's open tool calls and record its result. The call must already be saved by runs.append; its part names the tool and carries the input. Only the connection holding the run's claim can call it, and each call runs once: calling it again is refused. The request stays open while the tool runs and answers with the result's entry. Input the tool doesn't accept is recorded as an error result, so the model can correct it. The tool's processes are ended when the request is canceled, or when the run is stopped, fails or is let go; what the tool printed until then is the result.", b.call),
	}
}

func (b *Broker) list(context.Context, api.Engine, api.None) (listResult, error) {
	listed := make([]Tool, len(b.tools))

	for i, known := range b.tools {
		listed[i] = known.Tool
	}

	return listResult{Tools: listed}, nil
}

func (b *Broker) call(ctx context.Context, engine api.Engine, p callParams) (callResult, error) {
	called, err := b.chats.OpenCall(ctx, engine, p.Run, p.Call)
	if err != nil {
		return callResult{}, err
	}

	at := slices.IndexFunc(b.tools, func(known tool) bool { return known.Name == called.Name })
	if at < 0 {
		return callResult{}, &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("the server runs no tool named %q; tools.list names them, and runs.result records a tool the engine ran itself", called.Name)}
	}

	if startErr := b.chats.StartCall(ctx, engine, p.Run, p.Call); startErr != nil {
		return callResult{}, startErr
	}

	// Once started, the call must get a result whatever happens here, or its
	// run could never end. The caller may be gone by then, so the result is
	// saved under a context of its own.
	saving := context.WithoutCancel(ctx)
	saved := false

	defer func() {
		if !saved {
			_, _ = b.chats.Result(saving, p.Run, p.Call, "The server failed while running this tool, so no result was saved. The tool may or may not have run.", chats.OutcomeUnknown)
		}
	}()

	output, outcome := b.tools[at].check(called.Input)

	if outcome == chats.OutcomeOK {
		running, done := b.whileRunning(ctx, p.Run)
		output, outcome = b.tools[at].run(running, called.Input)

		done()
	}

	entry, err := b.chats.Result(saving, p.Run, p.Call, output, outcome)
	saved = err == nil

	return callResult{Entry: entry}, err
}

// whileRunning returns a context that ends when the request does or when the
// run stops running, whichever comes first. Canceling it is what ends a
// tool's processes, so a run that is stopped, fails or is let go takes its
// tools down with it.
func (b *Broker) whileRunning(ctx context.Context, run id.Run) (context.Context, context.CancelFunc) {
	running, cancel := context.WithCancel(ctx)

	go func() {
		defer cancel()

		_ = b.chats.WaitWhileRunning(running, run)
	}()

	return running, cancel
}

func define[I any](name, description string, run func(context.Context, I) (string, chats.Outcome)) (tool, error) {
	schema, err := jsonschema.For[I](nil)
	if err != nil {
		return tool{}, fmt.Errorf("tool %s: %w", name, err)
	}

	accepts, err := schema.Resolve(nil)
	if err != nil {
		return tool{}, fmt.Errorf("tool %s: %w", name, err)
	}

	published, err := json.Marshal(schema)
	if err != nil {
		return tool{}, fmt.Errorf("tool %s: %w", name, err)
	}

	return tool{
		Name:        name,
		Description: description,
		Input:       api.JSONObject(published),
		accepts:     accepts,
		run: func(ctx context.Context, raw api.JSONObject) (string, chats.Outcome) {
			var input I

			if err := json.Unmarshal(raw, &input); err != nil {
				return "The input doesn't fit " + name + ": " + err.Error(), chats.OutcomeError
			}

			return run(ctx, input)
		},
	}, nil
}

func (t tool) check(raw api.JSONObject) (string, chats.Outcome) {
	var input any

	if err := json.Unmarshal(raw, &input); err != nil {
		return "The input isn't JSON: " + err.Error(), chats.OutcomeError
	}

	if err := t.accepts.Validate(input); err != nil {
		return "The input doesn't fit " + t.Name + ": " + err.Error(), chats.OutcomeError
	}

	return "", chats.OutcomeOK
}
