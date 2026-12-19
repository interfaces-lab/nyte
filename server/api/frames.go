package api

import (
	"encoding/json/jsontext"
	"fmt"
	"reflect"
	"strings"

	"github.com/google/jsonschema-go/jsonschema"
)

// FrameType is the type field of a frame on GET /api/control, which says what
// kind of frame it is.
type FrameType string

// The types of text frame. Both sides send all four: a client calls methods
// and answers the callbacks of the services it serves, and the server answers
// methods and calls those callbacks.
const (
	// FrameRequest calls a method or a callback: a RequestFrame.
	FrameRequest FrameType = "request"
	// FrameCancel ends a call still running: a CancelFrame.
	FrameCancel FrameType = "cancel"
	// FrameEvent is one of a running call's events: an EventFrame.
	FrameEvent FrameType = "event"
	// FrameResponse ends a call with its result or error: a ResponseFrame.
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

// FrameTag is the type field of a frame of kind K. It always holds K's type,
// so a frame can't be written with the type of another.
type FrameTag[K frameKind] struct{}

// MarshalText writes K's type.
func (FrameTag[K]) MarshalText() ([]byte, error) {
	var kind K
	return []byte(kind.frameType()), nil
}

// JSONSchema returns the schema of K's type: that one string.
func (FrameTag[K]) JSONSchema() *jsonschema.Schema {
	var kind K
	return &jsonschema.Schema{Type: "string", Enum: []any{kind.frameType()}}
}

// RequestFrame calls a method. The server sends one too, to call a callback
// of a service the connection serves.
type RequestFrame struct {
	Type   FrameTag[requestKind] `json:"type" jsonschema:"Always request."`
	ID     string                `json:"id" jsonschema:"Any string the sender chooses, which it reuses only once it has read the response of the call that had it. Every frame of the call carries it."`
	Method string                `json:"method" jsonschema:"The method or callback to call, such as chats.read."`
	Params JSONObject            `json:"params,omitzero" jsonschema:"The method's params. Leaving them out is the same as {}."`
}

// CancelFrame asks a call the sender made to stop. A cancel that names no
// running call does nothing. The server answers a method it stops with the
// error canceled. A client answers a callback it stops with whatever error its
// handler ended with. A call that finishes first answers with its result.
type CancelFrame struct {
	Type FrameTag[cancelKind] `json:"type" jsonschema:"Always cancel."`
	ID   string               `json:"id" jsonschema:"The id of the call to stop."`
}

// EventFrame is one event of a running call whose method has events. A call
// sends any number of them before its response.
type EventFrame struct {
	Type  FrameTag[eventKind] `json:"type" jsonschema:"Always event."`
	ID    string              `json:"id" jsonschema:"The id of the call the event is for."`
	Event JSONObject          `json:"event" jsonschema:"The event, as the method's events schema describes it."`
}

// ResponseFrame ends a call, with its result or why it failed. It is the
// last frame of the call, and once the caller has read it, the call's id is
// free again.
type ResponseFrame struct {
	Type   FrameTag[responseKind] `json:"type" jsonschema:"Always response."`
	ID     string                 `json:"id" jsonschema:"The id of the call this ends."`
	Result JSONObject             `json:"result,omitzero" jsonschema:"The call's result, as the method's result schema describes it. Left out when the call failed."`
	Error  *Error                 `json:"error,omitzero" jsonschema:"Why the call failed. Left out when it succeeded."`
}

// SchemaName returns the name the API's schema gives a RequestFrame.
func (RequestFrame) SchemaName() string { return "frame.Request" }

// SchemaName returns the name the API's schema gives a CancelFrame.
func (CancelFrame) SchemaName() string { return "frame.Cancel" }

// SchemaName returns the name the API's schema gives an EventFrame.
func (EventFrame) SchemaName() string { return "frame.Event" }

// SchemaName returns the name the API's schema gives a ResponseFrame.
func (ResponseFrame) SchemaName() string { return "frame.Response" }

// describeFrames adds the frames' schemas to defs and returns a reference to
// each. Unlike a method's types, which may gain fields, a frame has its own
// fields alone, and a response has its result or its error, never both.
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

// WireFrame holds any frame as read, text or binary. Its Type says which of
// the other fields the frame uses, as the struct for that type, such as
// [RequestFrame], lists them.
type WireFrame struct {
	Type   FrameType      `json:"type"`
	ID     string         `json:"id"`
	Method string         `json:"method,omitzero"`
	Params jsontext.Value `json:"params,omitzero"`
	Event  jsontext.Value `json:"event,omitzero"`
	Result jsontext.Value `json:"result,omitzero"`
	Error  *Error         `json:"error,omitzero"`
}
