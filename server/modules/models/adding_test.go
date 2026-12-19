package models_test

import (
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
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
	owner.First("models.watch", params{}).JSON().
		Count("listings", 2).
		Equals("listings.0", params{"model": wide, "hidden": true}).
		Equals("listings.1", params{"model": narrow, "hidden": true})

	owner.Call("models.set_listings", params{"listings": []params{
		{"model": wide, "hidden": false},
		{"model": narrow, "hidden": false},
	}}).AssertOK()
	owner.First("models.watch", params{}).JSON().Count("listings", 0)
}
