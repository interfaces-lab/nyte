package nytetest

import (
	"encoding/json/jsontext"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
)

type Result struct {
	t         testing.TB
	method    string
	raw       jsontext.Value
	refused   *api.Error
	transport error
}

func (r *Result) AssertOK() *Result {
	r.t.Helper()

	if r.transport != nil {
		r.t.Fatalf("%s: %v", r.method, r.transport)
	}
	if r.refused != nil {
		r.t.Fatalf("%s was refused: %s: %s", r.method, r.refused.Code, r.refused.Message)
	}

	return r
}

func (r *Result) AssertCode(code api.Code) *Result {
	r.t.Helper()

	switch {
	case r.transport != nil:
		r.t.Errorf("%s: %v, want API error %s", r.method, r.transport, code)
	case r.refused == nil:
		r.t.Errorf("%s answered %s, want it refused with %s", r.method, r.raw, code)
	case r.refused.Code != code:
		r.t.Errorf("%s was refused with %s (%s), want %s", r.method, r.refused.Code, r.refused.Message, code)
	}

	return r
}

func (r *Result) Err() *api.Error {
	r.t.Helper()
	if r.transport != nil {
		r.t.Fatalf("%s: %v", r.method, r.transport)
	}
	return r.refused
}

func (r *Result) JSON() *JSON {
	r.t.Helper()
	r.AssertOK()

	return NewJSON(r.t, r.method+"'s answer", r.raw)
}

func (r *Result) String(path string) string {
	r.t.Helper()

	return r.JSON().String(path)
}

func (r *Result) Decode[T any](path string) T {
	r.t.Helper()

	return r.JSON().Decode[T](path)
}
