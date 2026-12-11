package broker

import (
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/extensions"
)

func TestToolInputValidationAndListing(t *testing.T) {
	t.Parallel()

	brk := newBenchBroker()
	listed, err := brk.list(t.Context(), api.Owner{}, api.None{})
	if err != nil {
		t.Fatal(err)
	}
	if len(listed.Tools) != 8 {
		t.Fatalf("tools.list returned %d tools, want 8", len(listed.Tools))
	}
	for _, item := range listed.Tools {
		if _, ok := brk.Present(item.Name); !ok {
			t.Errorf("Present(%q) = false, want true", item.Name)
		}
	}

	call := &chats.ToolCall{Context: t.Context()}
	cases := []struct {
		name  string
		tool  string
		input string
		want  string
	}{
		{name: "invalid json", tool: "shell", input: `{bad`, want: "The input isn't JSON:"},
		{name: "unknown field", tool: "shell", input: `{"cmd":"echo hi"}`, want: "The input doesn't fit shell:"},
		{name: "missing required field", tool: "edit", input: `{"path":"a.txt"}`, want: "The input doesn't fit edit:"},
		{name: "null scalar", tool: "shell", input: `{"command":"echo","background":null}`, want: "The input doesn't fit shell:"},
		{name: "float for int", tool: "await", input: `{"chat":"chat_01890a5d-ac96-774b-bcce-b302099a8057","timeout":1.5}`, want: "The input doesn't fit await:"},
		{name: "bad terminal id", tool: "job", input: `{"id":"not-a-term"}`, want: "The input doesn't fit job:"},
		{name: "delegate null model accepted by schema", tool: "delegate", input: `{"task":"","model":null}`, want: "task is empty"},
		{name: "escaped key accepted", tool: "edit", input: `{"\u0070ath":"rel.txt","new":"hi"}`, want: "this chat has no folder"},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			out, outcome := brk.execute(call, c.tool, api.JSONObject(c.input))
			if outcome != chats.OutcomeError || !strings.Contains(out, c.want) {
				t.Errorf("%s(%s) = (%q, %s), want error containing %q", c.tool, c.input, out, outcome, c.want)
			}
		})
	}
}

func newBenchBroker() *Broker {
	conversations := chats.New(nil, nil, "", nil, nil)
	added := extensions.New(nil, nil, conversations)
	return New(conversations, nil, nil, nil, added)
}

func BenchmarkNewBroker(b *testing.B) {
	b.ReportAllocs()
	for b.Loop() {
		_ = newBenchBroker()
	}
}

func BenchmarkBrokerList(b *testing.B) {
	brk := newBenchBroker()
	ctx := b.Context()
	b.ReportAllocs()
	b.ResetTimer()
	for b.Loop() {
		if _, err := brk.list(ctx, api.Owner{}, api.None{}); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkBrokerPresent(b *testing.B) {
	brk := newBenchBroker()
	b.ReportAllocs()
	b.ResetTimer()
	for b.Loop() {
		if _, ok := brk.Present("job"); !ok {
			b.Fatal("job tool not found")
		}
	}
}

func BenchmarkExecuteEditDispatch(b *testing.B) {
	brk := newBenchBroker()
	call := &chats.ToolCall{Context: b.Context()}
	input := api.JSONObject(`{"path":"relative.txt","old":"foo","new":"bar"}`)
	b.ReportAllocs()
	b.ResetTimer()
	for b.Loop() {
		_, _ = brk.execute(call, "edit", input)
	}
}

func BenchmarkExecuteJobDispatch(b *testing.B) {
	brk := newBenchBroker()
	call := &chats.ToolCall{Context: b.Context()}
	input := api.JSONObject(`{"id":"term_01890a5d-ac96-774b-bcce-b302099a8057"}`)
	b.ReportAllocs()
	b.ResetTimer()
	for b.Loop() {
		_, _ = brk.execute(call, "job", input)
	}
}

func BenchmarkExecuteDelegateDispatch(b *testing.B) {
	brk := newBenchBroker()
	call := &chats.ToolCall{Context: b.Context()}
	input := api.JSONObject(`{"task":"","model":{"provider":"acme","id":"m1"},"background":true}`)
	b.ReportAllocs()
	b.ResetTimer()
	for b.Loop() {
		_, _ = brk.execute(call, "delegate", input)
	}
}
