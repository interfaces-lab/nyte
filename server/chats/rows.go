package chats

import (
	"slices"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/api"
)

// ActivityKind is what a subagent's going run is doing.
type ActivityKind string

// The activities: thinking, writing the reply, or running a tool.
const (
	ActivityThinking ActivityKind = "thinking"
	ActivityWriting  ActivityKind = "writing"
	ActivityTool     ActivityKind = "tool"
)

// JSONSchema describes an ActivityKind as a string that takes one of the
// activities.
func (ActivityKind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{ActivityThinking, ActivityWriting, ActivityTool}}
}

// Activity is what a subagent's going run is doing now, as its chat's row says
// it, so its parent can follow it.
type Activity struct {
	Kind  ActivityKind   `json:"kind"`
	Name  string         `json:"name,omitzero" jsonschema:"with kind tool, the tool the run's latest open call calls"`
	Label string         `json:"label,omitzero" jsonschema:"with name, a line saying what the tool does, as a step's label"`
	Tool  *ToolView      `json:"tool,omitzero" jsonschema:"with name, how the tool presents itself, as a step's tool"`
	Input api.JSONObject `json:"input,omitzero" jsonschema:"with name, the tool's input when it takes at most 512 bytes"`
}

const activityInput = 512

// doing is what a run's row says of it: its latest open call, else what it is
// writing.
type doing struct {
	kind ActivityKind
	call Part
}

func (d doing) same(as doing) bool { return d.kind == as.kind && d.call.ID == as.call.ID }

// doing reads what the run is doing now. The caller holds c.mu.
func (w *working) doing() doing {
	if w.synced && len(w.open) > 0 {
		return doing{kind: ActivityTool, call: w.open[len(w.open)-1]}
	}
	for _, v := range slices.Backward(w.draft.tools) {
		if item := v; item.name != "" && item.kind == LiveTool {
			return doing{kind: ActivityTool, call: Part{ID: item.id, Name: item.name, Input: item.input}}
		}
	}
	if w.draft.after != w.head || len(w.draft.reply) == 0 {
		return doing{}
	}
	switch w.draft.reply[len(w.draft.reply)-1].kind {
	case LiveThinking:
		return doing{kind: ActivityThinking}
	case LiveText:
		return doing{kind: ActivityWriting}
	}
	return doing{}
}

func (c *Chats) activityOf(run doing) *Activity {
	if run.kind == "" {
		return nil
	}
	shown := &Activity{Kind: run.kind}
	if run.kind == ActivityTool {
		shown.Name = run.call.Name
		shown.Tool, shown.Label = c.present(run.call.Name, run.call.Input)
		if len(run.call.Input) <= activityInput {
			shown.Input = run.call.Input
		}
	}
	return shown
}
