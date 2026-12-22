package api

import (
	"encoding/json/jsontext"
	"fmt"
	"reflect"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"
)

type FrameType string

const (
	FrameRequest  FrameType = "request"
	FrameCancel   FrameType = "cancel"
	FrameEvent    FrameType = "event"
	FrameResponse FrameType = "response"
)

type frameKind interface{ frameType() FrameType }

type (
	requestKind  struct{}
	cancelKind   struct{}
	eventKind    struct{}
	responseKind struct{}
)

func (requestKind) frameType() FrameType  { return FrameRequest }
func (cancelKind) frameType() FrameType   { return FrameCancel }
func (eventKind) frameType() FrameType    { return FrameEvent }
func (responseKind) frameType() FrameType { return FrameResponse }

type FrameTag[K frameKind] struct{}

func (FrameTag[K]) MarshalText() ([]byte, error) {
	var kind K
	return []byte(kind.frameType()), nil
}

func (FrameTag[K]) JSONSchema() *jsonschema.Schema {
	var kind K
	return &jsonschema.Schema{Type: "string", Enum: []any{kind.frameType()}}
}

type RequestFrame struct {
	Type   FrameTag[requestKind] `json:"type" jsonschema:"Always request."`
	ID     string                `json:"id" jsonschema:"Any string the sender chooses, which it reuses only once it has read the response of the call that had it. Every frame of the call carries it."`
	Method string                `json:"method" jsonschema:"The method or callback to call, such as chats.read."`
	Params JSONObject            `json:"params,omitzero" jsonschema:"The method's params. Leaving them out is the same as {}."`
}

type CancelFrame struct {
	Type FrameTag[cancelKind] `json:"type" jsonschema:"Always cancel."`
	ID   string               `json:"id" jsonschema:"The id of the call to stop."`
}

type EventFrame struct {
	Type  FrameTag[eventKind] `json:"type" jsonschema:"Always event."`
	ID    string              `json:"id" jsonschema:"The id of the call the event is for."`
	Event JSONObject          `json:"event" jsonschema:"The event, as the method's events schema describes it."`
}

type ResponseFrame struct {
	Type   FrameTag[responseKind] `json:"type" jsonschema:"Always response."`
	ID     string                 `json:"id" jsonschema:"The id of the call this ends."`
	Result JSONObject             `json:"result,omitzero" jsonschema:"The call's result, as the method's result schema describes it. Left out when the call failed."`
	Error  *Error                 `json:"error,omitzero" jsonschema:"Why the call failed. Left out when it succeeded."`
}

func (RequestFrame) SchemaName() string { return "frame.Request" }

func (CancelFrame) SchemaName() string { return "frame.Cancel" }

func (EventFrame) SchemaName() string { return "frame.Event" }

func (ResponseFrame) SchemaName() string { return "frame.Response" }

func describeFrames(defs map[string]*jsonschema.Schema) []*jsonschema.Schema {
	closed := []string{"api.Error"}
	var refs []*jsonschema.Schema
	for _, t := range []reflect.Type{
		reflect.TypeFor[RequestFrame](),
		reflect.TypeFor[CancelFrame](),
		reflect.TypeFor[EventFrame](),
		reflect.TypeFor[ResponseFrame](),
	} {
		ref, err := closedShapeFor(t, defs)
		if err != nil {
			panic(fmt.Sprintf("api: frame %v: %v", t, err))
		}
		refs = append(refs, ref)
		closed = append(closed, strings.TrimPrefix(ref.Ref, "#/$defs/"))
	}
	for _, name := range closed {
		defs[name].AdditionalProperties = &jsonschema.Schema{Not: &jsonschema.Schema{}}
	}
	defs[(ResponseFrame{}).SchemaName()].OneOf = []*jsonschema.Schema{
		{Required: []string{"result"}},
		{Required: []string{"error"}},
	}
	return refs
}

type WireFrame struct {
	Type   FrameType      `json:"type"`
	ID     string         `json:"id"`
	Method string         `json:"method,omitzero"`
	Params jsontext.Value `json:"params,omitzero"`
	Event  jsontext.Value `json:"event,omitzero"`
	Result jsontext.Value `json:"result,omitzero"`
	Error  *Error         `json:"error,omitzero"`
}
