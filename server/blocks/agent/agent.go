package agent

import (
	"context"
	"sync"

	"github.com/interfaces-lab/nyte/server/blocks"
	"github.com/interfaces-lab/nyte/server/proto"
)

const Name = "agent"

var ErrNoRuntime = proto.NewError(proto.ErrUnsupported, "agent: agent blocks aren't available yet")

type Options struct {
	Model string `json:"model,omitempty"`
	Cwd   string `json:"cwd,omitempty"`
}

type PromptParams struct {
	Text string `json:"text"`
}

type TurnResult struct {
	Turn string `json:"turn"`
}

type Part struct {
	Turn string `json:"turn"`
	Kind string `json:"kind"`
	Text string `json:"text,omitempty"`
}

var agentSchema = sync.OnceValue(func() proto.CreatorSchema {
	return proto.CreatorSchema{
		Creator:     Name,
		Version:     1,
		Description: "An agent conversation.",
		Options:     proto.SchemaFor[Options](),
		Methods: []proto.MethodSchema{
			{Name: "prompt", Description: "Start a turn.", Params: proto.SchemaFor[PromptParams](), Result: proto.SchemaFor[TurnResult]()},
			{Name: "stop", Description: "Stop the running turn.", Params: proto.SchemaFor[proto.Empty](), Result: proto.SchemaFor[proto.Empty]()},
		},
		Inputs: []proto.EventSchema{
			{Name: "steer", Description: "Add guidance to the running turn.", Data: proto.SchemaFor[PromptParams]()},
		},
		Events: []proto.EventSchema{
			{Name: "turn_started", Data: proto.SchemaFor[TurnResult]()},
			{Name: "turn_finished", Data: proto.SchemaFor[TurnResult]()},
		},
		DataProtocols: []string{proto.DataAgentV1},
	}
})

func Schema() proto.CreatorSchema { return agentSchema() }

type Creator struct{}

func (Creator) Schema() proto.CreatorSchema { return Schema() }

func (Creator) Create(context.Context, blocks.CreateParams) (blocks.Block, error) {
	return nil, ErrNoRuntime
}
