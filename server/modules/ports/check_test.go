package ports_test

import (
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func TestACheckSaysWhetherTheServerCanConnectToThePort(t *testing.T) {
	t.Parallel()

	owner := nytetest.New(t).Owner()
	_, listening := listenTCP(t)
	closed, gone := listenTCP(t)
	if err := closed.Close(); err != nil {
		t.Fatal(err)
	}

	owner.Call("ports.check", params{"port": listening, "host": "127.0.0.1"}).JSON().Equals("open", true)
	owner.Call("ports.check", params{"port": gone, "host": "127.0.0.1"}).JSON().Equals("open", false)
}
