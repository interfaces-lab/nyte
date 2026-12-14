package models_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/nytetest"
)

func TestManyListingsChangeInOneCall(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner := app.Owner()
	wide, narrow := model{Provider: "acme", ID: "wide-1"}, model{Provider: "acme", ID: "narrow-1"}

	owner.Call("models.set_listings", params{"listings": []params{
		{"model": wide, "hidden": true},
		{"model": narrow, "starred": true},
		{"model": narrow, "hidden": true, "starred": false},
	}}).AssertOK()
	owner.Call("models.list", params{}).JSON().
		Count("listings", 2).
		Equals("listings.0", params{"model": wide, "hidden": true}).
		Equals("listings.1", params{"model": narrow, "hidden": true})

	owner.Call("models.set_listings", params{"listings": []params{
		{"model": wide, "hidden": false},
		{"model": narrow, "hidden": false},
	}}).AssertOK()
	owner.Call("models.list", params{}).JSON().Count("listings", 0)
}

func TestAnAddProviderCallIsAnsweredByTheEngine(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner := app.Owner()
	owner.Call("models.offered", params{"provider": "acme"}).AssertCode(api.CodeConflict)

	app.Engine().Serve(func(_ context.Context, method string, input jsontext.Value, _ func(any) error) (any, error) {
		var given struct {
			Provider string `json:"provider"`
		}
		if err := json.Unmarshal(input, &given); err != nil {
			return nil, err
		}
		if method != "models.offered" || given.Provider != "acme" {
			return nil, &api.Error{Code: api.CodeNotFound, Message: "There is no provider " + given.Provider + "."}
		}
		return params{"models": []params{offered("wide-1", nil)}}, nil
	}, "models")

	owner.Call("models.offered", params{"provider": "acme"}).JSON().Equals("models.0.id", "wide-1")
	if err := owner.Call("models.offered", params{"provider": "gone"}).AssertCode(api.CodeConflict).Err(); err.Message != "There is no provider gone." {
		t.Errorf("the engine's refusal reached the owner as %q", err.Message)
	}
}
